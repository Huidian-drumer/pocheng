using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using StrategyDefense.G45;
using StrategyDefense.SideAssault;
using UnityEngine;
using UnityEngine.Networking;
using Debug = UnityEngine.Debug;

namespace StrategyDefense.NO328OriginalRoadLiveMarch
{
    /// <summary>
    /// Windows loopback adapter for the isolated original-road march mode.  Every
    /// mutation is posted to the TypeScript authority; Unity only renders the
    /// resulting immutable snapshot and evidence.
    /// </summary>
    public sealed class NO328OriginalRoadLiveMarchBridgeClient : MonoBehaviour
    {
        [Serializable] private sealed class Response
        {
            public bool success;
            public long statusCode;
            public string error;
            public string body;
        }

        private sealed class PendingPost
        {
            public string path;
            public string json;
            public string acceptedMessage;
            public bool beginEvidenceOnAccepted;
        }

        [Serializable] private sealed class RuntimeEvidenceDocument
        {
            public string writtenAt;
            public string status;
            public string detail;
            public string mode;
            public string mapId;
            public string layoutId;
            public string mapLayoutVersion;
            public string mapHash;
            public string configId;
            public string configVersion;
            public string rulesBuildId;
            public string rulesBuildHash;
            public string bundleId;
            public string bundleHash;
            public string bridgeBaseUrl;
            public int ownedSidecarPid;
            public string matchId;
            public long tick;
            public string phaseText;
            public bool hudSnapshotApplied;
            public bool hudSelectionControlsInteractable;
            public bool hudActiveAndVisible;
            public bool hudPhaseReady;
            public bool gameplayMutatedByPresentation;
            public string inputContract;
        }

        public const string ExpectedMode = "NO328_ORIGINAL_ROAD_LIVE_MARCH_V1";
        public const int DefaultPort = 4322;
        public const string PackagedSidecarFileName = "no328-original-road-live-march-host.mjs";

        [Header("Sidecar")]
        public string bridgeBaseUrl = "http://127.0.0.1:4322";
        [Range(0.05f, 1f)] public float pollInterval = 0.12f;
        public bool autoLaunchWindowsSidecar = true;

        [Header("Frozen identity handshake")]
        public string expectedMapId;
        public string expectedLayoutId;
        public string expectedMapLayoutVersion;
        public string expectedMapHash;
        public string expectedConfigId;
        public string expectedConfigVersion;
        public string expectedRulesBuildId;
        public string expectedRulesBuildHash;
        public string expectedBundleId;
        public string expectedBundleHash;
        public string expectedBundleFileSha256;

        [Header("Presentation")]
        public SideAssaultPresentationController presentation;
        public NO328OriginalRoadLiveMarchHud hud;
        public NO328OriginalRoadLiveMarchDiagnostics diagnostics;
        public G45CameraController cameraController;
        public G45RuntimeEvidence runtimeEvidence;

        private readonly Queue<PendingPost> pendingPosts = new Queue<PendingPost>();
        private Process ownedSidecar;
        private SideAssaultGameplaySnapshotDto snapshot;
        private Coroutine postQueueCoroutine;
        private Coroutine arrivalHoldCoroutine;
        private bool polling;
        private bool connected;
        private bool identityValidated;
        private string lastFailure = string.Empty;
        private string appliedMatchId = string.Empty;
        private long lastAppliedSnapshotSequence;
        private int evidenceRunSequence;
        private string hudReadyMatchId = string.Empty;

        public SideAssaultGameplaySnapshotDto Snapshot => snapshot;
        public bool Connected => connected;

        private void Awake()
        {
            if (presentation == null) presentation = GetComponent<SideAssaultPresentationController>();
            if (hud == null) hud = GetComponentInChildren<NO328OriginalRoadLiveMarchHud>(true);
            if (diagnostics == null) diagnostics = GetComponent<NO328OriginalRoadLiveMarchDiagnostics>();
            if (runtimeEvidence == null) runtimeEvidence = GetComponent<G45RuntimeEvidence>();
            if (cameraController == null && Camera.main != null)
                cameraController = Camera.main.GetComponent<G45CameraController>();
            BindHud();
        }

        private void Start()
        {
            WriteBridgeRuntimeEvidence("STARTING", "Waiting for frozen live-march identity.");
            TryLaunchSidecar();
            StartCoroutine(PollLoop());
        }

        private void OnApplicationQuit()
        {
            diagnostics?.WriteDiagnostics("PLAYER_EXIT");
            StopOwnedSidecar();
        }

        private void OnDestroy()
        {
            StopOwnedSidecar();
        }

        private void BindHud()
        {
            if (hud == null) return;
            hud.OnRoleSelected = role => EnqueuePost(
                "/select-role",
                JsonUtility.ToJson(new SideAssaultRoleCommandDto { role = role, roleId = role }),
                "已选择" + RoleChinese(role) + "。 ");
            hud.OnRouteSelected = route => EnqueuePost(
                "/select-route",
                JsonUtility.ToJson(new SideAssaultRouteCommandDto { route = route, routeId = route }),
                "已选择" + RouteChinese(route) + "。 ");
            hud.OnSortie = () =>
            {
                string route = snapshot != null ? snapshot.StableRoute : string.Empty;
                // The evidence chain begins at the real Chinese UI onClick, before
                // the HTTP command is sent.  This preserves the visible pointer-to-
                // command boundary instead of starting after server acceptance.
                BeginEvidenceIfNeeded();
                EnqueuePost(
                    "/sortie",
                    JsonUtility.ToJson(new SideAssaultSortieCommandDto { route = route, routeId = route }),
                    "部队已从基地出战，将自动沿原道路行军。 ",
                    true);
            };
            hud.OnRally = () => EnqueuePost(
                "/rally",
                "{}",
                "已向全部出战部队下达集结：脱离局部追击并继续当前路线目标。 ");
            hud.OnRestart = () =>
            {
                ResetEvidence();
                EnqueuePost("/restart", "{}", "本场已重新开始。 ");
                cameraController?.ReturnHome();
            };
        }

        private void EnqueuePost(
            string path,
            string json,
            string acceptedMessage,
            bool beginEvidenceOnAccepted = false)
        {
            pendingPosts.Enqueue(new PendingPost
            {
                path = path,
                json = json,
                acceptedMessage = acceptedMessage,
                beginEvidenceOnAccepted = beginEvidenceOnAccepted
            });
            if (postQueueCoroutine == null)
                postQueueCoroutine = StartCoroutine(ProcessPostQueue());
        }

        private IEnumerator ProcessPostQueue()
        {
            while (pendingPosts.Count > 0)
            {
                PendingPost request = pendingPosts.Dequeue();
                yield return Post(request);
            }
            postQueueCoroutine = null;
        }

        private IEnumerator PollLoop()
        {
            while (true)
            {
                if (!polling)
                {
                    polling = true;
                    if (!identityValidated) yield return PollHealth();
                    if (identityValidated) yield return PollSnapshot();
                    polling = false;
                }
                yield return new WaitForSecondsRealtime(pollInterval);
            }
        }

        private IEnumerator PollHealth()
        {
            Response response = null;
            yield return Send("GET", "/health", null, value => response = value);
            if (response == null || !response.success)
            {
                connected = false;
                identityValidated = false;
                hud?.ApplySnapshot(snapshot, false, "正在连接战斗");
                yield break;
            }

            SideAssaultHealthDto health = null;
            try { health = JsonUtility.FromJson<SideAssaultHealthDto>(response.body); }
            catch (Exception exception)
            {
                Debug.LogWarning("[NO328_LIVE_MARCH_HEALTH_JSON_REJECTED] " + exception.Message);
            }
            string mismatch = ValidateHealth(health);
            if (!string.IsNullOrEmpty(mismatch))
            {
                connected = false;
                identityValidated = false;
                if (!string.Equals(lastFailure, mismatch, StringComparison.Ordinal))
                {
                    lastFailure = mismatch;
                    Debug.LogError("[NO328_LIVE_MARCH_IDENTITY_REJECTED] " + mismatch);
                    WriteBridgeRuntimeEvidence("REJECTED", mismatch);
                }
                hud?.ApplySnapshot(snapshot, false, "战斗核心身份不匹配，已拒绝旧服务。 ");
                yield break;
            }
            identityValidated = true;
            lastFailure = string.Empty;
            WriteBridgeRuntimeEvidence("PASS", "Health identity matched frozen live-march build.");
        }

        private IEnumerator PollSnapshot()
        {
            Response response = null;
            yield return Send("GET", "/snapshot", null, value => response = value);
            if (response == null || !response.success)
            {
                connected = false;
                hud?.ApplySnapshot(snapshot, false, "正在连接战斗");
                yield break;
            }
            if (!TryReadSnapshot(response.body, out SideAssaultGameplaySnapshotDto parsed))
            {
                connected = false;
                hud?.ApplySnapshot(snapshot, false, "战斗核心返回了无法识别的行军状态。 ");
                yield break;
            }
            ApplySnapshot(parsed);
        }

        private IEnumerator Post(PendingPost pending)
        {
            Response response = null;
            yield return Send("POST", pending.path, pending.json, value => response = value);
            if (response == null || !response.success)
            {
                hud?.ShowMessage("指令未执行：" + (response != null ? response.error : "没有收到响应。"), 3f);
                yield break;
            }

            SideAssaultActionEnvelopeDto envelope = null;
            try { envelope = JsonUtility.FromJson<SideAssaultActionEnvelopeDto>(response.body); }
            catch (Exception exception)
            {
                Debug.LogWarning("[NO328_LIVE_MARCH_ACTION_JSON_REJECTED] " + exception.Message);
            }
            bool rejected = envelope != null && (!envelope.ok || envelope.error != null
                || !string.IsNullOrEmpty(envelope.reason)
                || (envelope.result != null && !envelope.result.accepted));
            if (rejected)
            {
                string reason = envelope.error != null
                    ? (!string.IsNullOrEmpty(envelope.error.code) ? envelope.error.code : envelope.error.message)
                    : envelope.result != null ? envelope.result.reason : envelope.reason;
                hud?.ShowMessage(RejectionChinese(reason), 3.5f);
                // A later EXIT_OCCUPIED (or another rejected sortie) must not
                // terminate the continuous video that began with the first real
                // sortie click.  The accepted squads are still marching.
                yield break;
            }
            if (pending.beginEvidenceOnAccepted) BeginEvidenceIfNeeded();
            if (envelope != null && envelope.snapshot != null) ApplySnapshot(envelope.snapshot);
            else if (TryReadSnapshot(response.body, out SideAssaultGameplaySnapshotDto direct)) ApplySnapshot(direct);
            hud?.ShowMessage(!string.IsNullOrWhiteSpace(envelope?.message)
                ? envelope.message
                : pending.acceptedMessage, 2.2f);
        }

        private void ApplySnapshot(SideAssaultGameplaySnapshotDto value)
        {
            if (value == null || !identityValidated) return;
            if (!string.Equals(value.StableMode, ExpectedMode, StringComparison.Ordinal))
            {
                connected = false;
                identityValidated = false;
                hud?.ApplySnapshot(snapshot, false, "4322 端口运行的不是原路行军模式。 ");
                return;
            }
            string mismatch = ValidateSnapshotIdentity(value);
            if (!string.IsNullOrEmpty(mismatch))
            {
                connected = false;
                identityValidated = false;
                WriteBridgeRuntimeEvidence("REJECTED", mismatch);
                hud?.ApplySnapshot(snapshot, false, "行军状态版本不一致，已停止接入。 ");
                return;
            }

            bool matchChanged = !string.Equals(appliedMatchId, value.matchId, StringComparison.Ordinal);
            if (!matchChanged && value.StableSequence < lastAppliedSnapshotSequence) return;
            if (matchChanged)
            {
                appliedMatchId = value.matchId ?? string.Empty;
                lastAppliedSnapshotSequence = 0;
                if (arrivalHoldCoroutine != null)
                {
                    StopCoroutine(arrivalHoldCoroutine);
                    arrivalHoldCoroutine = null;
                }
            }
            lastAppliedSnapshotSequence = value.StableSequence;
            snapshot = value;
            connected = true;
            hud?.ApplySnapshot(snapshot, true);
            if (!string.Equals(hudReadyMatchId, snapshot.matchId, StringComparison.Ordinal)
                && hud != null && hud.IsReadyForPointerInput)
            {
                if (WriteBridgeRuntimeEvidence("HUD_READY",
                    "Player consumed the authoritative snapshot and exposed an active Chinese HUD with a ready phase."))
                    hudReadyMatchId = snapshot.matchId ?? string.Empty;
            }
            presentation?.ApplySnapshot(snapshot);
            diagnostics?.ApplySnapshot(snapshot);

            if (HasFinalResult(snapshot))
            {
                if (arrivalHoldCoroutine == null)
                    arrivalHoldCoroutine = StartCoroutine(HoldResultThenEndEvidence(snapshot.matchId));
            }
            else if (arrivalHoldCoroutine != null)
            {
                StopCoroutine(arrivalHoldCoroutine);
                arrivalHoldCoroutine = null;
            }
        }

        private IEnumerator HoldResultThenEndEvidence(string matchId)
        {
            yield return new WaitForSecondsRealtime(2.35f);
            if (snapshot != null
                && string.Equals(snapshot.matchId, matchId, StringComparison.Ordinal)
                && HasFinalResult(snapshot))
            {
                diagnostics?.WriteDiagnostics("FINAL_BATTLE_RESULT");
                runtimeEvidence?.EndContinuousRecording();
            }
            arrivalHoldCoroutine = null;
        }

        private static bool HasFinalResult(SideAssaultGameplaySnapshotDto value)
        {
            return value != null && (value.result != null
                || string.Equals(value.phase, "RESULT", StringComparison.OrdinalIgnoreCase));
        }

        private void BeginEvidenceIfNeeded()
        {
            if (runtimeEvidence == null || runtimeEvidence.IsRecording) return;
            evidenceRunSequence = Mathf.Max(evidenceRunSequence + 1,
                HighestExistingEvidenceRun(runtimeEvidence.EvidenceDirectory) + 1);
            string suffix = evidenceRunSequence.ToString("00");
            runtimeEvidence.ConfigureOutputProfile(
                "NO328_ORIGINAL_ROAD_LIVE_MARCH_真实连续流程_" + suffix + ".avi",
                "NO328_ORIGINAL_ROAD_LIVE_MARCH_WINDOWS_RUNTIME_METRICS_" + suffix + ".json");
            runtimeEvidence.ResetRun();
            runtimeEvidence.BeginContinuousRecording();
        }

        private void ResetEvidence()
        {
            if (arrivalHoldCoroutine != null)
            {
                StopCoroutine(arrivalHoldCoroutine);
                arrivalHoldCoroutine = null;
            }
            if (runtimeEvidence != null && runtimeEvidence.IsRecording) runtimeEvidence.ResetRun();
        }

        private static int HighestExistingEvidenceRun(string directory)
        {
            if (string.IsNullOrEmpty(directory) || !Directory.Exists(directory)) return 0;
            const string prefix = "NO328_ORIGINAL_ROAD_LIVE_MARCH_真实连续流程_";
            int highest = 0;
            foreach (string path in Directory.GetFiles(directory, prefix + "*.avi"))
            {
                string name = Path.GetFileNameWithoutExtension(path);
                if (int.TryParse(name.Substring(prefix.Length), out int parsed))
                    highest = Mathf.Max(highest, parsed);
            }
            return highest;
        }

        private IEnumerator Send(string method, string path, string json, Action<Response> completed)
        {
            using (var request = new UnityWebRequest(bridgeBaseUrl + path, method))
            {
                request.downloadHandler = new DownloadHandlerBuffer();
                if (string.Equals(method, "POST", StringComparison.Ordinal))
                {
                    request.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(json ?? "{}"));
                    request.SetRequestHeader("Content-Type", "application/json; charset=utf-8");
                }
                request.timeout = 5;
                yield return request.SendWebRequest();
                completed?.Invoke(new Response
                {
                    success = request.result == UnityWebRequest.Result.Success,
                    statusCode = request.responseCode,
                    error = !string.IsNullOrEmpty(request.error)
                        ? request.error
                        : request.downloadHandler != null ? request.downloadHandler.text : string.Empty,
                    body = request.downloadHandler != null ? request.downloadHandler.text : string.Empty
                });
            }
        }

        private static bool TryReadSnapshot(string json, out SideAssaultGameplaySnapshotDto value)
        {
            value = null;
            if (string.IsNullOrWhiteSpace(json)) return false;
            try
            {
                SideAssaultSnapshotEnvelopeDto envelope = JsonUtility.FromJson<SideAssaultSnapshotEnvelopeDto>(json);
                if (envelope != null && envelope.snapshot != null)
                {
                    value = envelope.snapshot;
                    return true;
                }
                SideAssaultGameplaySnapshotDto direct = JsonUtility.FromJson<SideAssaultGameplaySnapshotDto>(json);
                if (direct == null || string.IsNullOrWhiteSpace(direct.StableMode)) return false;
                value = direct;
                return true;
            }
            catch (Exception exception)
            {
                Debug.LogWarning("[NO328_LIVE_MARCH_SNAPSHOT_JSON_REJECTED] " + exception.Message);
                return false;
            }
        }

        private string ValidateHealth(SideAssaultHealthDto health)
        {
            if (health == null) return "HEALTH_JSON_MISSING";
            if (!health.ok) return health.error != null ? health.error.message : "HEALTH_NOT_OK";
            if (!string.Equals(health.StableMode, ExpectedMode, StringComparison.Ordinal))
                return Mismatch("mode", ExpectedMode, health.StableMode);
            return ValidateIdentity(
                health.mapId, health.layoutId, health.mapLayoutVersion,
                !string.IsNullOrEmpty(health.mapHash) ? health.mapHash : health.contentHash,
                health.configId, health.configVersion, health.rulesBuildId, health.rulesBuildHash,
                health.bundleId, health.bundleHash);
        }

        private string ValidateSnapshotIdentity(SideAssaultGameplaySnapshotDto value)
        {
            return ValidateIdentity(
                value.mapId, value.layoutId, value.mapLayoutVersion,
                !string.IsNullOrEmpty(value.mapHash) ? value.mapHash : value.contentHash,
                value.configId, value.configVersion, value.rulesBuildId, value.rulesBuildHash,
                value.bundleId, value.bundleHash);
        }

        private string ValidateIdentity(
            string mapId, string layoutId, string mapLayoutVersion, string mapHash,
            string configId, string configVersion, string rulesBuildId, string rulesBuildHash,
            string bundleId, string bundleHash)
        {
            string[] mismatches =
            {
                Match("mapId", expectedMapId, mapId),
                Match("layoutId", expectedLayoutId, layoutId),
                Match("mapLayoutVersion", expectedMapLayoutVersion, mapLayoutVersion),
                Match("mapHash", expectedMapHash, mapHash),
                Match("configId", expectedConfigId, configId),
                Match("configVersion", expectedConfigVersion, configVersion),
                Match("rulesBuildId", expectedRulesBuildId, rulesBuildId),
                Match("rulesBuildHash", expectedRulesBuildHash, rulesBuildHash),
                Match("bundleId", expectedBundleId, bundleId),
                Match("bundleHash", expectedBundleHash, bundleHash)
            };
            return mismatches.FirstOrDefault(value => !string.IsNullOrEmpty(value)) ?? string.Empty;
        }

        private static string Match(string name, string expected, string actual)
        {
            if (string.IsNullOrWhiteSpace(expected)) return name + " expected identity is empty";
            return string.Equals(expected, actual, StringComparison.Ordinal)
                ? string.Empty
                : Mismatch(name, expected, actual);
        }

        private static string Mismatch(string name, string expected, string actual)
        {
            return name + " expected=" + expected + " actual=" + (actual ?? "<null>");
        }

        private void TryLaunchSidecar()
        {
#if !UNITY_WEBGL
            if (!autoLaunchWindowsSidecar) return;
            try
            {
                string repositoryRoot = Path.GetFullPath(Path.Combine(Application.dataPath, "..", ".."));
                string playerRoot = Path.GetDirectoryName(Application.dataPath);
                string bundle = Application.isEditor
                    ? Path.Combine(repositoryRoot, "dist-road-live-march-bridge", PackagedSidecarFileName)
                    : Path.Combine(playerRoot ?? string.Empty, "GameplayBridge", PackagedSidecarFileName);
                if (!File.Exists(bundle))
                {
                    Debug.LogWarning("[NO328_LIVE_MARCH_SIDECAR_MISSING] " + bundle);
                    WriteBridgeRuntimeEvidence("SIDECAR_MISSING", bundle);
                    return;
                }
                string fileHash = FileSha256(bundle);
                string bundleHash = "sha256:" + fileHash;
                if (!string.Equals(fileHash, expectedBundleFileSha256, StringComparison.OrdinalIgnoreCase)
                    || !string.Equals(bundleHash, expectedBundleHash, StringComparison.Ordinal))
                {
                    Debug.LogError("[NO328_LIVE_MARCH_PACKAGED_SIDECAR_REJECTED] computed="
                        + bundleHash + " expected=" + expectedBundleHash);
                    WriteBridgeRuntimeEvidence("REJECTED", "Packaged sidecar hash mismatch.");
                    return;
                }
                var info = new ProcessStartInfo
                {
                    FileName = "node.exe",
                    Arguments = "\"" + bundle + "\"",
                    WorkingDirectory = Path.GetDirectoryName(bundle),
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                AddIdentityEnvironment(info);
                ownedSidecar = Process.Start(info);
                if (ownedSidecar != null)
                {
                    Debug.Log("[NO328_LIVE_MARCH_SIDECAR_STARTED] pid=" + ownedSidecar.Id);
                    WriteBridgeRuntimeEvidence("LAUNCHED", "Owned sidecar process started.");
                }
            }
            catch (Exception exception)
            {
                Debug.LogWarning("[NO328_LIVE_MARCH_SIDECAR_START_FAILED] " + exception.Message);
                WriteBridgeRuntimeEvidence("LAUNCH_FAILED", exception.Message);
            }
#endif
        }

        private void AddIdentityEnvironment(ProcessStartInfo info)
        {
            info.EnvironmentVariables["ROAD_LIVE_MARCH_BRIDGE_PORT"] = DefaultPort.ToString();
            info.EnvironmentVariables["PORT"] = DefaultPort.ToString();
            info.EnvironmentVariables["ROAD_LIVE_MARCH_EXPECTED_MODE_ID"] = ExpectedMode;
            info.EnvironmentVariables["ROAD_LIVE_MARCH_EXPECTED_MAP_ID"] = expectedMapId;
            info.EnvironmentVariables["ROAD_LIVE_MARCH_EXPECTED_LAYOUT_ID"] = expectedLayoutId;
            info.EnvironmentVariables["ROAD_LIVE_MARCH_EXPECTED_MAP_LAYOUT_VERSION"] = expectedMapLayoutVersion;
            info.EnvironmentVariables["ROAD_LIVE_MARCH_EXPECTED_MAP_HASH"] = expectedMapHash;
            info.EnvironmentVariables["ROAD_LIVE_MARCH_EXPECTED_CONFIG_ID"] = expectedConfigId;
            info.EnvironmentVariables["ROAD_LIVE_MARCH_EXPECTED_CONFIG_VERSION"] = expectedConfigVersion;
            info.EnvironmentVariables["ROAD_LIVE_MARCH_EXPECTED_RULES_BUILD_ID"] = expectedRulesBuildId;
            info.EnvironmentVariables["ROAD_LIVE_MARCH_EXPECTED_RULES_BUILD_HASH"] = expectedRulesBuildHash;
            info.EnvironmentVariables["ROAD_LIVE_MARCH_EXPECTED_BUNDLE_ID"] = expectedBundleId;
            info.EnvironmentVariables["ROAD_LIVE_MARCH_EXPECTED_BUNDLE_HASH"] = expectedBundleHash;
        }

        private void StopOwnedSidecar()
        {
#if !UNITY_WEBGL
            if (ownedSidecar == null) return;
            try
            {
                if (!ownedSidecar.HasExited) ownedSidecar.Kill();
                ownedSidecar.Dispose();
            }
            catch (Exception exception)
            {
                Debug.LogWarning("[NO328_LIVE_MARCH_SIDECAR_STOP_FAILED] " + exception.Message);
            }
            finally
            {
                ownedSidecar = null;
            }
#endif
        }

        private bool WriteBridgeRuntimeEvidence(string status, string detail)
        {
            string temporaryPath = string.Empty;
            try
            {
                string directory = ResolveEvidenceDirectory();
                Directory.CreateDirectory(directory);
                string finalPath = Path.Combine(
                    directory,
                    "NO328_ORIGINAL_ROAD_LIVE_MARCH_BRIDGE_RUNTIME.json");
                temporaryPath = finalPath + ".tmp-" + Guid.NewGuid().ToString("N");
                var document = new RuntimeEvidenceDocument
                {
                    writtenAt = DateTime.Now.ToString("O"),
                    status = status,
                    detail = detail,
                    mode = ExpectedMode,
                    mapId = expectedMapId,
                    layoutId = expectedLayoutId,
                    mapLayoutVersion = expectedMapLayoutVersion,
                    mapHash = expectedMapHash,
                    configId = expectedConfigId,
                    configVersion = expectedConfigVersion,
                    rulesBuildId = expectedRulesBuildId,
                    rulesBuildHash = expectedRulesBuildHash,
                    bundleId = expectedBundleId,
                    bundleHash = expectedBundleHash,
                    bridgeBaseUrl = bridgeBaseUrl,
                    ownedSidecarPid = ownedSidecar != null ? ownedSidecar.Id : 0,
                    matchId = snapshot != null ? snapshot.matchId : string.Empty,
                    tick = snapshot != null ? snapshot.tick : 0,
                    phaseText = hud != null ? hud.VisiblePhaseText : string.Empty,
                    hudSnapshotApplied = hud != null && hud.SnapshotAppliedAndConnected,
                    hudSelectionControlsInteractable = hud != null && hud.HasUsableSelectionControls,
                    hudActiveAndVisible = hud != null && hud.IsHudActiveAndVisible,
                    hudPhaseReady = hud != null && hud.HasReadyPhaseText,
                    gameplayMutatedByPresentation = false,
                    inputContract = "Unity UI pointer -> HTTP command -> TypeScript Simulation; no Transform gameplay authority"
                };
                File.WriteAllText(temporaryPath, JsonUtility.ToJson(document, true) + "\n");
                if (File.Exists(finalPath)) File.Replace(temporaryPath, finalPath, null);
                else File.Move(temporaryPath, finalPath);
                temporaryPath = string.Empty;
                return true;
            }
            catch (Exception exception)
            {
                Debug.LogWarning("[NO328_LIVE_MARCH_RUNTIME_EVIDENCE_FAILED] " + exception.Message);
                return false;
            }
            finally
            {
                if (!string.IsNullOrEmpty(temporaryPath) && File.Exists(temporaryPath))
                {
                    try { File.Delete(temporaryPath); }
                    catch (Exception exception)
                    {
                        Debug.LogWarning("[NO328_LIVE_MARCH_RUNTIME_EVIDENCE_TEMP_CLEANUP_FAILED] "
                            + exception.Message);
                    }
                }
            }
        }

        private static string ResolveEvidenceDirectory()
        {
            string[] args = Environment.GetCommandLineArgs();
            for (int index = 0; index < args.Length - 1; index++)
            {
                if (string.Equals(args[index], "-roadLiveMarchEvidenceDir", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(args[index], "-g45EvidenceDir", StringComparison.OrdinalIgnoreCase))
                    return Path.GetFullPath(args[index + 1]);
            }
            return Path.GetFullPath(Path.Combine(Application.dataPath, "..", "Evidence"));
        }

        private static string FileSha256(string path)
        {
            using (SHA256 sha = SHA256.Create())
            using (FileStream stream = File.OpenRead(path))
                return string.Concat(sha.ComputeHash(stream).Select(value => value.ToString("x2")));
        }

        private static string RoleChinese(string role)
        {
            switch ((role ?? string.Empty).ToLowerInvariant())
            {
                case "infantry": return "步兵";
                case "spearman": return "长枪兵";
                case "archer": return "弓兵";
                case "shield": return "盾兵";
                default: return "兵种";
            }
        }

        private static string RouteChinese(string route)
        {
            return string.Equals(route, "FLANK", StringComparison.OrdinalIgnoreCase) ? "侧路" : "主路";
        }

        private static string RejectionChinese(string reason)
        {
            switch ((reason ?? string.Empty).ToUpperInvariant())
            {
                case "EXIT_OCCUPIED":
                case "SPAWN_OCCUPIED":
                    return "基地出口暂时被占用，请稍后再出战。 ";
                case "NO_ROLE_SELECTED": return "请先选择兵种。 ";
                case "NO_ROUTE_SELECTED": return "请先选择主路或侧路。 ";
                case "ROLE_EXHAUSTED": return "该兵种已全部出战。 ";
                case "INVALID_ROUTE": return "所选路线不可用。 ";
                case "NOT_ACTIVE": return "当前还不能出战。 ";
                default: return "指令未执行：" + (string.IsNullOrWhiteSpace(reason) ? "未知原因" : reason);
            }
        }
    }
}
