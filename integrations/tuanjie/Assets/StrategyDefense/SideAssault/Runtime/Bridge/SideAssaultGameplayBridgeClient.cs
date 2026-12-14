using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using StrategyDefense.G45;
using UnityEngine;
using UnityEngine.Networking;
using Debug = UnityEngine.Debug;

namespace StrategyDefense.SideAssault
{
    /// <summary>
    /// Thin HTTP adapter for SIDE_ASSAULT_MODE_V1.  All state mutations are sent
    /// to the loopback sidecar; this component only polls and presents snapshots.
    /// </summary>
    public sealed class SideAssaultGameplayBridgeClient : MonoBehaviour
    {
        private sealed class Response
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
        }

        public const string ExpectedMode = "SIDE_ASSAULT_MODE_V1";
        public const int DefaultPort = 4321;
        public const string PackagedSidecarFileName = "no328-side-assault-gameplay-host.mjs";

        [Header("Sidecar")]
        public string bridgeBaseUrl = "http://127.0.0.1:4321";
        [Range(0.05f, 1f)] public float pollInterval = 0.12f;
        public bool autoLaunchWindowsSidecar = true;

        [Header("Frozen sidecar identity handshake")]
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
        public SideAssaultChineseHud hud;
        public G45CameraController cameraController;
        public G45RuntimeEvidence runtimeEvidence;

        private Process ownedSidecar;
        private SideAssaultGameplaySnapshotDto snapshot;
        private bool polling;
        private bool connected;
        private bool identityValidated;
        private string lastFailure = string.Empty;
        private long lastEventSequence;
        private string evidenceEndedMatch = string.Empty;
        private Coroutine resultHoldCoroutine;
        private int evidenceRunSequence;
        private readonly Queue<PendingPost> pendingPosts = new Queue<PendingPost>();
        private Coroutine postQueueCoroutine;
        private string appliedMatchId = string.Empty;
        private long lastAppliedSnapshotSequence;

        public SideAssaultGameplaySnapshotDto Snapshot => snapshot;
        public bool Connected => connected;

        private void Awake()
        {
            if (presentation == null) presentation = GetComponent<SideAssaultPresentationController>();
            if (hud == null) hud = GetComponentInChildren<SideAssaultChineseHud>(true);
            if (runtimeEvidence == null) runtimeEvidence = GetComponent<G45RuntimeEvidence>();
            if (cameraController == null && Camera.main != null)
                cameraController = Camera.main.GetComponent<G45CameraController>();
            BindHud();
        }

        private void Start()
        {
            TryLaunchSidecar();
            StartCoroutine(PollLoop());
        }

        private void BindHud()
        {
            if (hud == null) return;
            hud.OnStart = () =>
            {
                BeginEvidence();
                EnqueuePost("/start", "{}", "奇袭战已开始，请选择角色和路线。");
            };
            hud.OnRoleSelected = role => EnqueuePost(
                "/select-role",
                JsonUtility.ToJson(new SideAssaultRoleCommandDto { role = role, roleId = role }),
                "已选择" + RoleChinese(role) + "。");
            hud.OnRouteSelected = route => EnqueuePost(
                "/select-route",
                JsonUtility.ToJson(new SideAssaultRouteCommandDto { route = route, routeId = route }),
                "已选择" + RouteChinese(route) + "。");
            hud.OnSortie = () =>
            {
                string route = snapshot != null ? snapshot.StableRoute : string.Empty;
                EnqueuePost(
                    "/sortie",
                    JsonUtility.ToJson(new SideAssaultSortieCommandDto { route = route, routeId = route }),
                    "部队已经出战。");
            };
            hud.OnCommand = SendCommand;
            hud.OnRestart = () =>
            {
                ResetEvidence();
                EnqueuePost("/restart", "{}", "战场已经重置。");
                cameraController?.ReturnHome();
            };
            hud.OnReturnBattle = () => cameraController?.ReturnHome();
            hud.OnOverview = () => cameraController?.ShowOverview();
        }

        private void SendCommand(string command)
        {
            string route = snapshot != null ? snapshot.StableRoute : string.Empty;
            if (string.Equals(command, "TURN", StringComparison.OrdinalIgnoreCase))
            {
                // Route buttons select both the next sortie lane and the explicit
                // TURN destination. Never infer an opposite lane from a primary
                // task: mixed-lane squads make that inference ambiguous.
                route = snapshot != null
                    ? (!string.IsNullOrEmpty(snapshot.selectedRouteId)
                        ? snapshot.selectedRouteId
                        : snapshot.selectedRoute)
                    : string.Empty;
                if (string.IsNullOrEmpty(route))
                {
                    hud?.ShowMessage("请先点击主路或侧路，选择转向目标。", 3f);
                    return;
                }
            }
            var payload = new SideAssaultCommandDto
            {
                command = command,
                kind = command,
                route = route,
                routeId = route
            };
            EnqueuePost("/command", JsonUtility.ToJson(payload), CommandMessage(command));
        }

        private void EnqueuePost(string path, string json, string acceptedMessage)
        {
            pendingPosts.Enqueue(new PendingPost
            {
                path = path,
                json = json,
                acceptedMessage = acceptedMessage
            });
            if (postQueueCoroutine == null)
                postQueueCoroutine = StartCoroutine(ProcessPostQueue());
        }

        private IEnumerator ProcessPostQueue()
        {
            while (pendingPosts.Count > 0)
            {
                PendingPost request = pendingPosts.Dequeue();
                yield return Post(request.path, request.json, request.acceptedMessage);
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
                    if (identityValidated)
                    {
                        yield return PollSnapshot();
                        if (connected) yield return PollEvents();
                    }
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
                hud?.ApplySnapshot(snapshot, false, "正在验证 4321 端口的侧路奇袭核心……");
                yield break;
            }

            SideAssaultHealthDto health = null;
            try { health = JsonUtility.FromJson<SideAssaultHealthDto>(response.body); }
            catch (Exception exception)
            {
                Debug.LogWarning("[SIDE_ASSAULT_HEALTH_JSON_REJECTED] " + exception.Message);
            }
            string mismatch = ValidateHealth(health);
            if (!string.IsNullOrEmpty(mismatch))
            {
                connected = false;
                identityValidated = false;
                if (!string.Equals(lastFailure, mismatch, StringComparison.Ordinal))
                {
                    lastFailure = mismatch;
                    Debug.LogError("[SIDE_ASSAULT_IDENTITY_REJECTED] " + mismatch);
                }
                hud?.ApplySnapshot(snapshot, false, "战斗核心身份不匹配，已拒绝旧服务。 ");
                yield break;
            }
            identityValidated = true;
            lastFailure = string.Empty;
            Debug.Log("[SIDE_ASSAULT_IDENTITY_ACCEPTED] bundle=" + health.bundleHash);
        }

        private IEnumerator PollSnapshot()
        {
            Response response = null;
            yield return Send("GET", "/snapshot", null, value => response = value);
            if (response == null || !response.success)
            {
                // A few early side-assault host drafts exposed /state.  Keeping
                // this read-only fallback costs no authority and makes packaged
                // Players tolerant of those builds while /snapshot stays canonical.
                if (response != null && response.statusCode == 404)
                    yield return Send("GET", "/state", null, value => response = value);
            }
            if (response == null || !response.success)
            {
                connected = false;
                string failure = response == null ? "NO_RESPONSE" : response.error;
                if (!string.Equals(lastFailure, failure, StringComparison.Ordinal))
                {
                    lastFailure = failure;
                    Debug.LogWarning("[SIDE_ASSAULT_SNAPSHOT_UNAVAILABLE] " + failure);
                }
                hud?.ApplySnapshot(snapshot, false, "正在连接 4321 端口的侧路奇袭核心……");
                yield break;
            }

            if (!TryReadSnapshot(response.body, out SideAssaultGameplaySnapshotDto parsed))
            {
                connected = false;
                hud?.ApplySnapshot(snapshot, false, "战斗核心返回了无法识别的战局。 ");
                yield break;
            }
            ApplySnapshot(parsed);
        }

        private IEnumerator PollEvents()
        {
            string requestedMatch = snapshot != null ? snapshot.matchId : string.Empty;
            Response response = null;
            yield return Send("GET", "/events?after=" + lastEventSequence, null,
                value => response = value);
            if (response == null || !response.success) yield break;
            SideAssaultEventEnvelopeDto envelope = null;
            try { envelope = JsonUtility.FromJson<SideAssaultEventEnvelopeDto>(response.body); }
            catch (Exception exception)
            {
                Debug.LogWarning("[SIDE_ASSAULT_EVENTS_JSON_REJECTED] " + exception.Message);
            }
            if (envelope == null || !envelope.ok) yield break;
            SideAssaultEventBatchDto batch = envelope.eventBatch ?? envelope.events;
            if (batch == null || snapshot == null
                || !string.Equals(requestedMatch, snapshot.matchId, StringComparison.Ordinal)
                || !string.Equals(batch.matchId, snapshot.matchId, StringComparison.Ordinal))
                yield break;
            if (batch.hasGap)
            {
                // The snapshot was applied immediately before this event poll.
                // Rebase transient presentation to that authoritative state and
                // skip the incomplete batch instead of presenting partial VFX.
                lastEventSequence = Math.Max(lastEventSequence, batch.latestSequence);
                presentation?.ApplySnapshot(snapshot);
                hud?.ShowMessage("战斗事件有缺失，已按最新战场状态恢复显示。", 3f);
                Debug.LogWarning("[SIDE_ASSAULT_EVENT_GAP_RECOVERED] oldest="
                    + batch.oldestAvailableSequence + " latest=" + batch.latestSequence);
                yield break;
            }
            foreach (SideAssaultPresentationEventDto evt in batch.events
                         ?? Array.Empty<SideAssaultPresentationEventDto>())
                if (evt != null && !string.Equals(evt.matchId, snapshot.matchId, StringComparison.Ordinal))
                    yield break;
            try { presentation?.ApplyEvents(batch.events); }
            catch (Exception exception)
            {
                Debug.LogError("[SIDE_ASSAULT_EVENTS_PRESENTATION_FAILED] " + exception);
            }
            lastEventSequence = Math.Max(lastEventSequence, batch.latestSequence);
        }

        private IEnumerator Post(string path, string json, string acceptedMessage)
        {
            Response response = null;
            yield return Send("POST", path, json, value => response = value);
            if (response == null || !response.success)
            {
                string message = response == null ? "没有收到战斗核心响应。" : response.error;
                hud?.ShowMessage("指令未执行：" + message, 3f);
                if (string.Equals(path, "/start", StringComparison.Ordinal)) ResetEvidence();
                yield break;
            }

            SideAssaultActionEnvelopeDto envelope = null;
            try { envelope = JsonUtility.FromJson<SideAssaultActionEnvelopeDto>(response.body); }
            catch (Exception exception)
            {
                Debug.LogWarning("[SIDE_ASSAULT_ACTION_JSON_REJECTED] " + exception.Message);
            }
            bool rejected = envelope != null && (!envelope.ok || envelope.error != null
                || !string.IsNullOrEmpty(envelope.reason)
                || (envelope.result != null && !envelope.result.accepted));
            if (rejected)
            {
                string reason = envelope.error != null
                    ? envelope.error.message
                    : envelope.result != null
                        ? envelope.result.reason
                        : envelope.reason;
                hud?.ShowMessage("指令未执行：" + RejectionChinese(reason), 3f);
                if (string.Equals(path, "/start", StringComparison.Ordinal)) ResetEvidence();
                yield break;
            }
            if (envelope != null && envelope.snapshot != null) ApplySnapshot(envelope.snapshot);
            else if (TryReadSnapshot(response.body, out SideAssaultGameplaySnapshotDto direct)) ApplySnapshot(direct);
            hud?.ShowMessage(!string.IsNullOrEmpty(envelope?.message)
                ? envelope.message
                : acceptedMessage, 2.2f);
        }

        private void ApplySnapshot(SideAssaultGameplaySnapshotDto value)
        {
            if (value == null) return;
            string mode = value.StableMode;
            if (!string.IsNullOrEmpty(mode)
                && !string.Equals(mode, ExpectedMode, StringComparison.Ordinal))
            {
                connected = false;
                hud?.ApplySnapshot(snapshot, false, "4321 端口运行的不是侧路奇袭模式。 ");
                Debug.LogError("[SIDE_ASSAULT_MODE_REJECTED] expected=" + ExpectedMode + " actual=" + mode);
                return;
            }
            if (!identityValidated)
            {
                connected = false;
                return;
            }
            string snapshotMismatch = ValidateSnapshotIdentity(value);
            if (!string.IsNullOrEmpty(snapshotMismatch))
            {
                connected = false;
                identityValidated = false;
                Debug.LogError("[SIDE_ASSAULT_SNAPSHOT_IDENTITY_REJECTED] " + snapshotMismatch);
                hud?.ApplySnapshot(snapshot, false, "战局版本与已验证核心不一致，已停止接入。 ");
                return;
            }
            bool matchChanged = !string.Equals(appliedMatchId, value.matchId, StringComparison.Ordinal);
            if (!matchChanged && value.StableSequence < lastAppliedSnapshotSequence)
            {
                Debug.Log("[SIDE_ASSAULT_STALE_SNAPSHOT_IGNORED] match=" + value.matchId
                    + " sequence=" + value.StableSequence
                    + " applied=" + lastAppliedSnapshotSequence);
                return;
            }
            if (matchChanged)
            {
                lastEventSequence = 0;
                lastAppliedSnapshotSequence = 0;
                appliedMatchId = value.matchId ?? string.Empty;
            }
            lastAppliedSnapshotSequence = value.StableSequence;
            snapshot = value;
            connected = true;
            lastFailure = string.Empty;
            presentation?.ApplySnapshot(snapshot);
            hud?.ApplySnapshot(snapshot, true);
            if (IsEnded(snapshot) && !string.Equals(evidenceEndedMatch, snapshot.matchId, StringComparison.Ordinal))
            {
                evidenceEndedMatch = snapshot.matchId ?? string.Empty;
                if (resultHoldCoroutine != null) StopCoroutine(resultHoldCoroutine);
                resultHoldCoroutine = StartCoroutine(HoldResultAndEndEvidence(snapshot.matchId));
            }
        }

        private IEnumerator HoldResultAndEndEvidence(string matchId)
        {
            // Acceptance capture must include an unambiguous result card for at
            // least two seconds after the authoritative terminal snapshot.
            yield return new WaitForSecondsRealtime(2.35f);
            if (snapshot == null
                || !string.Equals(snapshot.matchId, matchId, StringComparison.Ordinal)
                || !IsEnded(snapshot))
            {
                resultHoldCoroutine = null;
                yield break;
            }
            runtimeEvidence?.EndContinuousRecording();
            resultHoldCoroutine = null;
        }

        private void BeginEvidence()
        {
            if (runtimeEvidence == null) return;
            if (resultHoldCoroutine != null)
            {
                StopCoroutine(resultHoldCoroutine);
                resultHoldCoroutine = null;
            }
            evidenceEndedMatch = string.Empty;
            if (runtimeEvidence.IsRecording) runtimeEvidence.ResetRun();
            ConfigureFreshEvidenceProfile();
            // Reset after reserving the new profile so the next manifest is
            // created under the fresh name, never over a completed prior run.
            runtimeEvidence.ResetRun();
            runtimeEvidence.BeginContinuousRecording();
        }

        private void ResetEvidence()
        {
            if (resultHoldCoroutine != null)
            {
                StopCoroutine(resultHoldCoroutine);
                resultHoldCoroutine = null;
            }
            evidenceEndedMatch = string.Empty;
            // Preserve a completed metrics document. Only an interrupted live
            // capture is finalized/reset in its already-reserved run profile.
            if (runtimeEvidence != null && runtimeEvidence.IsRecording)
                runtimeEvidence.ResetRun();
        }

        private void ConfigureFreshEvidenceProfile()
        {
            int candidate = Mathf.Max(1, evidenceRunSequence + 1);
            string directory = runtimeEvidence.EvidenceDirectory;
            if (!string.IsNullOrEmpty(directory))
            {
                candidate = Mathf.Max(candidate, HighestExistingEvidenceRun(directory) + 1);
                while (EvidenceProfileExists(directory, candidate)) candidate += 1;
            }
            evidenceRunSequence = candidate;
            string suffix = candidate.ToString("00");
            runtimeEvidence.ConfigureOutputProfile(
                "NO328_SIDE_ASSAULT_真实连续流程_" + suffix + ".avi",
                "NO328_SIDE_ASSAULT_WINDOWS_RUNTIME_METRICS_" + suffix + ".json");
            Debug.Log("[SIDE_ASSAULT_EVIDENCE_PROFILE_RESERVED] run=" + candidate);
        }

        private static bool EvidenceProfileExists(string directory, int oneBasedRun)
        {
            string suffix = Mathf.Max(1, oneBasedRun).ToString("00");
            return File.Exists(Path.Combine(directory,
                       "NO328_SIDE_ASSAULT_真实连续流程_" + suffix + ".avi"))
                   || File.Exists(Path.Combine(directory,
                       "NO328_SIDE_ASSAULT_WINDOWS_RUNTIME_METRICS_" + suffix + ".json"));
        }

        private static int HighestExistingEvidenceRun(string directory)
        {
            if (!Directory.Exists(directory)) return 0;
            const string videoPrefix = "NO328_SIDE_ASSAULT_真实连续流程_";
            const string metricsPrefix = "NO328_SIDE_ASSAULT_WINDOWS_RUNTIME_METRICS_";
            int highest = 0;
            foreach (string path in Directory.GetFiles(directory, "NO328_SIDE_ASSAULT_*.*"))
            {
                string name = Path.GetFileNameWithoutExtension(path);
                string suffix = name.StartsWith(videoPrefix, StringComparison.Ordinal)
                    ? name.Substring(videoPrefix.Length)
                    : name.StartsWith(metricsPrefix, StringComparison.Ordinal)
                        ? name.Substring(metricsPrefix.Length)
                        : string.Empty;
                if (int.TryParse(suffix, out int parsed)) highest = Mathf.Max(highest, parsed);
            }
            return highest;
        }

        private static bool TryReadSnapshot(string json, out SideAssaultGameplaySnapshotDto value)
        {
            value = null;
            if (string.IsNullOrWhiteSpace(json)) return false;
            try
            {
                SideAssaultSnapshotEnvelopeDto envelope =
                    JsonUtility.FromJson<SideAssaultSnapshotEnvelopeDto>(json);
                if (envelope != null && envelope.snapshot != null)
                {
                    value = envelope.snapshot;
                    return true;
                }
                SideAssaultGameplaySnapshotDto direct =
                    JsonUtility.FromJson<SideAssaultGameplaySnapshotDto>(json);
                if (direct == null) return false;
                bool recognizable = !string.IsNullOrEmpty(direct.mode)
                    || !string.IsNullOrEmpty(direct.modeId)
                    || !string.IsNullOrEmpty(direct.phase)
                    || !string.IsNullOrEmpty(direct.matchId);
                if (!recognizable) return false;
                value = direct;
                return true;
            }
            catch (Exception exception)
            {
                Debug.LogWarning("[SIDE_ASSAULT_SNAPSHOT_JSON_REJECTED] " + exception.Message);
                return false;
            }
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
                    error = request.error,
                    body = request.downloadHandler != null ? request.downloadHandler.text : string.Empty
                });
            }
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
                    ? Path.Combine(repositoryRoot, "dist-side-assault-bridge", PackagedSidecarFileName)
                    : Path.Combine(playerRoot ?? string.Empty, "GameplayBridge", PackagedSidecarFileName);
                if (!File.Exists(bundle))
                {
                    Debug.LogWarning("[SIDE_ASSAULT_SIDECAR_MISSING] " + bundle);
                    return;
                }
                string fileHash = FileSha256(bundle);
                string bundleHash = "sha256:" + fileHash;
                if (string.IsNullOrEmpty(expectedBundleFileSha256)
                    || string.IsNullOrEmpty(expectedBundleHash)
                    || !string.Equals(fileHash, expectedBundleFileSha256,
                        StringComparison.OrdinalIgnoreCase)
                    || !string.Equals(bundleHash, expectedBundleHash, StringComparison.Ordinal))
                {
                    Debug.LogError("[SIDE_ASSAULT_PACKAGED_SIDECAR_REJECTED] computed="
                        + bundleHash + " expected=" + expectedBundleHash);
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
                info.EnvironmentVariables["SIDE_ASSAULT_BRIDGE_PORT"] = DefaultPort.ToString();
                info.EnvironmentVariables["PORT"] = DefaultPort.ToString();
                info.EnvironmentVariables["SIDE_ASSAULT_EXPECTED_MODE_ID"] = ExpectedMode;
                info.EnvironmentVariables["SIDE_ASSAULT_EXPECTED_MAP_ID"] = expectedMapId;
                info.EnvironmentVariables["SIDE_ASSAULT_EXPECTED_LAYOUT_ID"] = expectedLayoutId;
                info.EnvironmentVariables["SIDE_ASSAULT_EXPECTED_MAP_LAYOUT_VERSION"] = expectedMapLayoutVersion;
                info.EnvironmentVariables["SIDE_ASSAULT_EXPECTED_MAP_HASH"] = expectedMapHash;
                info.EnvironmentVariables["SIDE_ASSAULT_EXPECTED_CONFIG_ID"] = expectedConfigId;
                info.EnvironmentVariables["SIDE_ASSAULT_EXPECTED_CONFIG_VERSION"] = expectedConfigVersion;
                info.EnvironmentVariables["SIDE_ASSAULT_EXPECTED_RULES_BUILD_ID"] = expectedRulesBuildId;
                info.EnvironmentVariables["SIDE_ASSAULT_EXPECTED_RULES_BUILD_HASH"] = expectedRulesBuildHash;
                info.EnvironmentVariables["SIDE_ASSAULT_EXPECTED_BUNDLE_ID"] = expectedBundleId;
                info.EnvironmentVariables["SIDE_ASSAULT_EXPECTED_BUNDLE_HASH"] = expectedBundleHash;
                ownedSidecar = Process.Start(info);
                if (ownedSidecar != null)
                    Debug.Log("[SIDE_ASSAULT_SIDECAR_STARTED] pid=" + ownedSidecar.Id);
            }
            catch (Exception exception)
            {
                Debug.LogWarning("[SIDE_ASSAULT_SIDECAR_START_FAILED] " + exception.Message);
            }
#endif
        }

        private string ValidateHealth(SideAssaultHealthDto health)
        {
            if (health == null) return "HEALTH_JSON_MISSING";
            if (!health.ok) return health.error != null ? health.error.message : "HEALTH_NOT_OK";
            if (!string.Equals(health.StableMode, ExpectedMode, StringComparison.Ordinal))
                return Mismatch("mode", ExpectedMode, health.StableMode);
            if (health.port != 0 && health.port != DefaultPort)
                return Mismatch("port", DefaultPort.ToString(), health.port.ToString());
            string expectedMissing = FirstMissingExpectedIdentity();
            if (!string.IsNullOrEmpty(expectedMissing)) return "SCENE_IDENTITY_MISSING " + expectedMissing;
            if (!string.Equals(health.identityHandshake, "EXPECTED_VALUES_VALIDATED", StringComparison.Ordinal))
                return Mismatch("identityHandshake", "EXPECTED_VALUES_VALIDATED", health.identityHandshake);
            if (!string.Equals(health.mapId, expectedMapId, StringComparison.Ordinal))
                return Mismatch("mapId", expectedMapId, health.mapId);
            if (!string.Equals(health.layoutId, expectedLayoutId, StringComparison.Ordinal))
                return Mismatch("layoutId", expectedLayoutId, health.layoutId);
            if (!string.Equals(health.mapLayoutVersion, expectedMapLayoutVersion, StringComparison.Ordinal))
                return Mismatch("mapLayoutVersion", expectedMapLayoutVersion, health.mapLayoutVersion);
            string actualMapHash = !string.IsNullOrEmpty(health.mapHash) ? health.mapHash : health.contentHash;
            if (!string.Equals(actualMapHash, expectedMapHash, StringComparison.Ordinal))
                return Mismatch("mapHash", expectedMapHash, actualMapHash);
            if (!string.Equals(health.configId, expectedConfigId, StringComparison.Ordinal))
                return Mismatch("configId", expectedConfigId, health.configId);
            if (!string.Equals(health.configVersion, expectedConfigVersion, StringComparison.Ordinal))
                return Mismatch("configVersion", expectedConfigVersion, health.configVersion);
            if (!string.Equals(health.rulesBuildId, expectedRulesBuildId, StringComparison.Ordinal))
                return Mismatch("rulesBuildId", expectedRulesBuildId, health.rulesBuildId);
            if (!string.Equals(health.rulesBuildHash, expectedRulesBuildHash, StringComparison.Ordinal))
                return Mismatch("rulesBuildHash", expectedRulesBuildHash, health.rulesBuildHash);
            if (!string.Equals(health.bundleId, expectedBundleId, StringComparison.Ordinal))
                return Mismatch("bundleId", expectedBundleId, health.bundleId);
            if (!string.Equals(health.bundleHash, expectedBundleHash, StringComparison.Ordinal))
                return Mismatch("bundleHash", expectedBundleHash, health.bundleHash);
            return string.Empty;
        }

        private string FirstMissingExpectedIdentity()
        {
            if (string.IsNullOrEmpty(expectedMapId)) return nameof(expectedMapId);
            if (string.IsNullOrEmpty(expectedLayoutId)) return nameof(expectedLayoutId);
            if (string.IsNullOrEmpty(expectedMapLayoutVersion)) return nameof(expectedMapLayoutVersion);
            if (string.IsNullOrEmpty(expectedMapHash)) return nameof(expectedMapHash);
            if (string.IsNullOrEmpty(expectedConfigId)) return nameof(expectedConfigId);
            if (string.IsNullOrEmpty(expectedConfigVersion)) return nameof(expectedConfigVersion);
            if (string.IsNullOrEmpty(expectedRulesBuildId)) return nameof(expectedRulesBuildId);
            if (string.IsNullOrEmpty(expectedRulesBuildHash)) return nameof(expectedRulesBuildHash);
            if (string.IsNullOrEmpty(expectedBundleId)) return nameof(expectedBundleId);
            if (string.IsNullOrEmpty(expectedBundleHash)) return nameof(expectedBundleHash);
            if (string.IsNullOrEmpty(expectedBundleFileSha256)) return nameof(expectedBundleFileSha256);
            return string.Empty;
        }

        private string ValidateSnapshotIdentity(SideAssaultGameplaySnapshotDto value)
        {
            if (value == null) return "SNAPSHOT_MISSING";
            if (!string.Equals(value.StableMode, ExpectedMode, StringComparison.Ordinal))
                return Mismatch("snapshot.mode", ExpectedMode, value.StableMode);
            if (!string.Equals(value.mapId, expectedMapId, StringComparison.Ordinal))
                return Mismatch("snapshot.mapId", expectedMapId, value.mapId);
            if (!string.Equals(value.layoutId, expectedLayoutId, StringComparison.Ordinal))
                return Mismatch("snapshot.layoutId", expectedLayoutId, value.layoutId);
            if (!string.Equals(value.mapLayoutVersion, expectedMapLayoutVersion, StringComparison.Ordinal))
                return Mismatch("snapshot.mapLayoutVersion", expectedMapLayoutVersion, value.mapLayoutVersion);
            string actualMapHash = !string.IsNullOrEmpty(value.mapHash) ? value.mapHash : value.contentHash;
            if (!string.Equals(actualMapHash, expectedMapHash, StringComparison.Ordinal))
                return Mismatch("snapshot.mapHash", expectedMapHash, actualMapHash);
            if (!string.Equals(value.configId, expectedConfigId, StringComparison.Ordinal))
                return Mismatch("snapshot.configId", expectedConfigId, value.configId);
            if (!string.Equals(value.configVersion, expectedConfigVersion, StringComparison.Ordinal))
                return Mismatch("snapshot.configVersion", expectedConfigVersion, value.configVersion);
            if (!string.Equals(value.rulesBuildId, expectedRulesBuildId, StringComparison.Ordinal))
                return Mismatch("snapshot.rulesBuildId", expectedRulesBuildId, value.rulesBuildId);
            if (!string.Equals(value.rulesBuildHash, expectedRulesBuildHash, StringComparison.Ordinal))
                return Mismatch("snapshot.rulesBuildHash", expectedRulesBuildHash, value.rulesBuildHash);
            if (!string.Equals(value.bundleId, expectedBundleId, StringComparison.Ordinal))
                return Mismatch("snapshot.bundleId", expectedBundleId, value.bundleId);
            if (!string.Equals(value.bundleHash, expectedBundleHash, StringComparison.Ordinal))
                return Mismatch("snapshot.bundleHash", expectedBundleHash, value.bundleHash);
            return string.Empty;
        }

        private static string Mismatch(string field, string expected, string actual)
        {
            return field + " expected=" + expected + " actual=" + actual;
        }

        private static string FileSha256(string path)
        {
            using (SHA256 sha = SHA256.Create())
            using (FileStream stream = File.OpenRead(path))
                return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", string.Empty)
                    .ToLowerInvariant();
        }

        private void OnApplicationQuit()
        {
#if !UNITY_WEBGL
            try
            {
                if (ownedSidecar != null && !ownedSidecar.HasExited)
                {
                    ownedSidecar.Kill();
                    ownedSidecar.WaitForExit(800);
                }
            }
            catch
            {
                // Externally managed or already-exited sidecars need no cleanup.
            }
#endif
        }

        private static bool IsEnded(SideAssaultGameplaySnapshotDto value)
        {
            if (value == null) return false;
            string phase = value.phase ?? string.Empty;
            return !string.IsNullOrEmpty(value.StableWinner)
                || string.Equals(phase, "RESULT", StringComparison.OrdinalIgnoreCase)
                || string.Equals(phase, "ENDED", StringComparison.OrdinalIgnoreCase)
                || string.Equals(phase, "VICTORY", StringComparison.OrdinalIgnoreCase)
                || string.Equals(phase, "DEFEAT", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsMain(string route)
        {
            return (route ?? string.Empty).IndexOf("MAIN", StringComparison.OrdinalIgnoreCase) >= 0
                || (route ?? string.Empty).IndexOf("主", StringComparison.Ordinal) >= 0;
        }

        private static string RoleChinese(string role)
        {
            switch ((role ?? string.Empty).ToLowerInvariant())
            {
                case "spearman": return "长枪兵";
                case "archer": return "弓兵";
                case "shield": return "盾兵";
                default: return "步兵";
            }
        }

        private static string RouteChinese(string route)
        {
            return IsMain(route) ? "主路" : "侧路";
        }

        private static string CommandMessage(string command)
        {
            switch ((command ?? string.Empty).ToUpperInvariant())
            {
                case "ADVANCE": return "全队进攻。";
                case "ATTACK_TOWER": return "优先攻击炮塔。";
                case "RALLY": return "部队正在集结。";
                case "TURN": return "部队转向另一条路线。";
                case "RETREAT": return "部队正在撤回蓝方营地。";
                default: return "命令已下达。";
            }
        }

        private static string RejectionChinese(string reason)
        {
            if (string.IsNullOrEmpty(reason)) return "当前操作未被战斗核心接受。";
            switch (reason.ToUpperInvariant())
            {
                case "NO_ROLE_SELECTED": return "请先选择角色。";
                case "NO_ROUTE_SELECTED": return "请先选择主路或侧路。";
                case "NOT_SORTIED": return "请先让部队出战。";
                case "NO_SORTIED_SQUADS": return "当前没有已出战的部队。";
                case "ALREADY_SORTIED": return "部队已经在战场上。";
                case "NOT_ACTIVE": return "请先开始战局。";
                case "NOT_COMBAT": return "当前还不能下达战斗命令。";
                case "ROLE_EXHAUSTED": return "该角色的预备队已出战。";
                case "INVALID_ROUTE": return "该路线不可用。";
                case "INVALID_RALLY_POINT": return "集结点无效。";
                case "RALLY_ALREADY_USED": return "本场的集结命令已使用。";
                case "TARGET_DESTROYED": return "目标已被摧毁。";
                case "NO_SQUAD_ACCEPTED": return "当前没有部队能执行该命令。";
                case "MATCH_ENDED": return "本场战斗已经结束。";
                case "INVALID_COMMAND": return "该命令当前不可用。";
                default: return reason;
            }
        }
    }
}
