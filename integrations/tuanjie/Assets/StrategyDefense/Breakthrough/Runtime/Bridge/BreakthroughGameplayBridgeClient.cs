using System;
using System.Collections;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
#if !UNITY_WEBGL
using System.Net.Http;
using System.Threading.Tasks;
#endif
using StrategyDefense.G45;
using StrategyDefense.NO328;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.Networking;

namespace StrategyDefense.Breakthrough
{
    /// <summary>
    /// HTTP transport and pointer-to-command adapter for the breakthrough mode.
    /// It never advances the simulation or resolves gameplay locally.
    /// </summary>
    public sealed class BreakthroughGameplayBridgeClient : MonoBehaviour
    {
        private sealed class Response
        {
            public bool success;
            public long statusCode;
            public string error;
            public string body;
        }

        [Serializable]
        private sealed class BridgeRuntimeEvidence
        {
            public string task = "V1_NO328_CORE_VISIBLE_AND_STATION_LIVENESS_FIX";
            public string generatedAtUtc;
            public string identityStatus;
            public string detail;
            public string bridgeBaseUrl;
            public string bundlePath;
            public string bundleFileSha256;
            public int ownedProcessId;
            public bool ownedProcessExited;
            public int ownedProcessExitCode;
            public string expectedConfigId;
            public string expectedConfigVersion;
            public string expectedRulesBuildId;
            public string expectedRulesBuildHash;
            public string expectedBundleId;
            public string expectedBundleHash;
            public string expectedMapHash;
            public string actualConfigId;
            public string actualConfigVersion;
            public string actualRulesBuildId;
            public string actualRulesBuildHash;
            public string actualBundleId;
            public string actualBundleHash;
            public string actualMapHash;
        }

        public string bridgeBaseUrl = "http://127.0.0.1:4320";
        [Range(0.05f, 1f)] public float pollInterval = 0.1f;
        public bool autoLaunchWindowsSidecar = true;
        public Camera worldCamera;
        public BreakthroughMapBindingLoader mapBinding;
        public BreakthroughMapCoordinateAdapter coordinates;
        public NO328GroundSurfaceRaycaster groundSurface;
        public BreakthroughPresentationController presentation;
        public BreakthroughChineseHud hud;
        public G45CameraController cameraController;
        public G45RuntimeEvidence evidence;
        [Header("Frozen sidecar identity handshake")]
        public string expectedConfigId;
        public string expectedConfigVersion;
        public string expectedRulesBuildId;
        public string expectedRulesBuildHash;
        public string expectedBundleId;
        public string expectedBundleHash;
        public string expectedBundleFileSha256;

        private Process ownedSidecar;
        private BreakthroughGameplaySnapshotDto snapshot;
        private long lastEventSequence;
        private bool connected;
        private bool polling;
        private int commandSequence;
        private string lastFailure = string.Empty;
        private string evidenceEndedMatchId = string.Empty;
        private Coroutine evidenceResultHoldCoroutine;
        private int evidenceRunSequence;
        private bool evidenceProfilePrepared;
        private long authorityGeneration;
        private bool identityValidated;
        private BreakthroughHealthDto lastHealth;
        private string sidecarBundlePath = string.Empty;
        private string sidecarBundleFileSha256 = string.Empty;
        private string lastIdentityFailure = string.Empty;
        private bool sidecarLaunchAttempted;
        private float sidecarHealthNotBefore;

        public bool Connected => connected;
        public BreakthroughGameplaySnapshotDto Snapshot => snapshot;

        private void Awake()
        {
            if (worldCamera == null) worldCamera = Camera.main;
            if (mapBinding == null) mapBinding = GetComponent<BreakthroughMapBindingLoader>();
            if (coordinates == null) coordinates = GetComponent<BreakthroughMapCoordinateAdapter>();
            if (presentation == null) presentation = GetComponent<BreakthroughPresentationController>();
            if (hud == null) hud = GetComponent<BreakthroughChineseHud>();
            if (cameraController == null && worldCamera != null)
                cameraController = worldCamera.GetComponent<G45CameraController>();
            if (evidence == null) evidence = GetComponent<G45RuntimeEvidence>();
            BindHud();
        }

        private void Start()
        {
            StartCoroutine(BeginAfterMapReady());
            StartCoroutine(PollLoop());
        }

        private void Update()
        {
            if (snapshot == null || snapshot.phase != "COMBAT" || cameraController == null) return;
            if (!cameraController.TryConsumeWorldClick(out Vector2 screenPoint)) return;
            if (EventSystem.current != null && EventSystem.current.IsPointerOverGameObject()) return;
            HandleWorldClick(screenPoint);
        }

        private void OnApplicationQuit()
        {
#if !UNITY_WEBGL
            try
            {
                if (ownedSidecar != null && !ownedSidecar.HasExited)
                {
                    ownedSidecar.Kill();
                    ownedSidecar.WaitForExit(1000);
                }
            }
            catch
            {
                // The sidecar may already have exited or may be externally owned.
            }
#endif
            WriteBridgeRuntimeEvidence("PLAYER_EXIT", "Player shutdown completed.");
        }

        private IEnumerator BeginAfterMapReady()
        {
            while (mapBinding != null && mapBinding.IsLoading) yield return null;
            if (mapBinding == null || !mapBinding.IsReady)
            {
                UnityEngine.Debug.LogError("[BREAKTHROUGH_BRIDGE_NOT_STARTED] map binding unavailable: "
                    + (mapBinding == null ? "missing component" : mapBinding.Error));
                yield break;
            }
            TryLaunchSidecar();
        }

        private void BindHud()
        {
            if (hud == null) return;
            hud.OnStartAttack = () => StartCoroutine(Post(
                "/start",
                "{}",
                "进攻开始。选择兵种后点击高亮出兵区。",
                BeginAcceptedRunEvidence));
            hud.OnRoleSelected = role => StartCoroutine(Post(
                "/select-role",
                JsonUtility.ToJson(new BreakthroughRoleCommandDto { role = role }),
                "已选择部队，点击主路或侧路出兵区。"));
            hud.OnBeginRally = () => StartCoroutine(Post("/begin-rally", "{}", "请选择防御塔或敌方指挥所。"));
            hud.OnCancel = () => StartCoroutine(Post("/cancel", "{}", "已取消当前操作。"));
            hud.OnRestart = () =>
            {
                StartCoroutine(Post(
                    "/restart",
                    "{}",
                    "新的突破战已经准备好。",
                    () =>
                    {
                        evidenceEndedMatchId = string.Empty;
                        cameraController?.ReturnHome();
                        ResetEvidenceForRestart();
                    }));
            };
            hud.OnReturnHome = () => cameraController?.ReturnHome();
            hud.OnOverview = () => cameraController?.ShowOverview();
            hud.OnMore = () => hud.ShowMessage(
                "选兵后点击高亮地面出战；部队会自动推进与交锋。集结可改向防御塔或指挥所。",
                6f);
        }

        private IEnumerator PollLoop()
        {
            while (true)
            {
                if (!polling)
                {
                    polling = true;
                    bool mayValidateIdentity = !autoLaunchWindowsSidecar
                        || (sidecarLaunchAttempted
                            && Time.realtimeSinceStartup >= sidecarHealthNotBefore);
                    if (!identityValidated && mayValidateIdentity) yield return GetHealth();
                    if (identityValidated)
                    {
                        yield return GetSnapshot();
                        if (connected) yield return GetEvents();
                    }
                    polling = false;
                }
                yield return new WaitForSecondsRealtime(pollInterval);
            }
        }

        private IEnumerator GetHealth()
        {
            if (!OwnedSidecarIsViable(out string ownedProcessFailure))
            {
                RejectOwnedSidecar(ownedProcessFailure);
                yield break;
            }
            Response response = null;
            yield return Send("GET", "/health", null, value => response = value);
            if (response == null || !response.success)
            {
                connected = false;
                identityValidated = false;
                hud?.ApplySnapshot(null, false, "正在验证本地突破战核心版本……");
                yield break;
            }
            // Re-check after the response. A new Node process that lost the port
            // race can answer no requests itself while an older, byte-identical
            // process answers /health. Its owned PID exit is therefore a hard
            // rejection even when every returned identity field happens to match.
            if (!OwnedSidecarIsViable(out ownedProcessFailure))
            {
                RejectOwnedSidecar(ownedProcessFailure);
                yield break;
            }

            BreakthroughHealthDto health = null;
            try { health = JsonUtility.FromJson<BreakthroughHealthDto>(response.body); }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogWarning("[BREAKTHROUGH_HEALTH_JSON_REJECTED] " + exception.Message);
            }
            string mismatch;
            bool valid = health != null && health.ok;
            if (!valid) mismatch = health == null ? "HEALTH_JSON_MISSING" : "HEALTH_NOT_OK";
            else if (!string.Equals(
                         health.identityHandshake,
                         "EXPECTED_VALUES_VALIDATED",
                         StringComparison.Ordinal))
            {
                valid = false;
                mismatch = "identityHandshake expected=EXPECTED_VALUES_VALIDATED actual="
                    + health.identityHandshake;
            }
            else valid = IdentityMatches(
                health.protocolVersion,
                health.modeId,
                health.mapId,
                health.layoutId,
                health.mapLayoutVersion,
                health.contentHash,
                health.mapHash,
                health.configId,
                health.configVersion,
                health.rulesBuildId,
                health.rulesBuildHash,
                health.bundleId,
                health.bundleHash,
                out mismatch);
            if (!valid)
            {
                connected = false;
                identityValidated = false;
                lastHealth = health;
                if (!string.Equals(lastIdentityFailure, mismatch, StringComparison.Ordinal))
                {
                    lastIdentityFailure = mismatch;
                    UnityEngine.Debug.LogError("[BREAKTHROUGH_HEALTH_IDENTITY_REJECTED] " + mismatch);
                    WriteBridgeRuntimeEvidence("REJECTED", mismatch);
                }
                hud?.ApplySnapshot(null, false, "本地突破战核心版本不匹配，已拒绝连接。" );
                yield break;
            }

            lastHealth = health;
            identityValidated = true;
            lastIdentityFailure = string.Empty;
            WriteBridgeRuntimeEvidence("PASS", "Health/config/rules/bundle/map identity matched.");
            UnityEngine.Debug.Log("[BREAKTHROUGH_HEALTH_IDENTITY_PASS] bundle=" + health.bundleHash);
        }

        private IEnumerator GetSnapshot()
        {
            long requestGeneration = authorityGeneration;
            Response response = null;
            yield return Send("GET", "/snapshot", null, value => response = value);
            if (response == null || !response.success)
            {
                string failure = response == null
                    ? "NO_RESPONSE"
                    : "code=" + response.statusCode + " error=" + response.error;
                if (!string.Equals(lastFailure, failure, StringComparison.Ordinal))
                {
                    lastFailure = failure;
                    UnityEngine.Debug.LogWarning("[BREAKTHROUGH_SNAPSHOT_FAILED] " + failure);
                }
                connected = false;
                hud?.ApplySnapshot(null, false, "正在连接本地突破战核心……");
                yield break;
            }

            BreakthroughSnapshotEnvelopeDto envelope = null;
            try
            {
                envelope = JsonUtility.FromJson<BreakthroughSnapshotEnvelopeDto>(response.body);
            }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogWarning("[BREAKTHROUGH_SNAPSHOT_JSON_REJECTED] " + exception.Message);
            }
            if (envelope == null || !envelope.ok || envelope.snapshot == null)
            {
                connected = false;
                hud?.ApplySnapshot(null, false, "战斗状态格式不兼容。请重新启动。" );
                yield break;
            }
            BreakthroughGameplaySnapshotDto candidate = envelope.snapshot;
            if (requestGeneration != authorityGeneration)
            {
                UnityEngine.Debug.LogWarning("[BREAKTHROUGH_STALE_SNAPSHOT_REJECTED] requestGeneration="
                    + requestGeneration + " currentGeneration=" + authorityGeneration);
                yield break;
            }
            if (!TryApplyAuthoritativeSnapshot(candidate, "poll")) yield break;
        }

        private IEnumerator GetEvents()
        {
            long requestGeneration = authorityGeneration;
            string requestMatchId = snapshot != null ? snapshot.matchId : string.Empty;
            Response response = null;
            yield return Send("GET", "/events?after=" + lastEventSequence, null, value => response = value);
            if (response == null || !response.success) yield break;
            BreakthroughEventEnvelopeDto envelope = null;
            try { envelope = JsonUtility.FromJson<BreakthroughEventEnvelopeDto>(response.body); }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogWarning("[BREAKTHROUGH_EVENTS_JSON_REJECTED] " + exception.Message);
            }
            if (envelope == null || !envelope.ok) yield break;
            BreakthroughEventBatchDto batch = envelope.eventBatch ?? envelope.events;
            if (batch == null) yield break;
            if (requestGeneration != authorityGeneration
                || snapshot == null
                || !string.Equals(requestMatchId, snapshot.matchId, StringComparison.Ordinal)
                || !string.Equals(batch.matchId, snapshot.matchId, StringComparison.Ordinal)
                || (batch.events ?? Array.Empty<BreakthroughPresentationEventDto>()).Any(evt =>
                    evt != null && !string.Equals(evt.matchId, snapshot.matchId, StringComparison.Ordinal)))
            {
                UnityEngine.Debug.LogWarning("[BREAKTHROUGH_STALE_EVENT_BATCH_REJECTED] batchMatch="
                    + (batch.matchId ?? "<missing>") + " currentMatch="
                    + (snapshot != null ? snapshot.matchId : "<none>")
                    + " requestGeneration=" + requestGeneration
                    + " currentGeneration=" + authorityGeneration);
                yield break;
            }
            try { presentation?.ApplyEvents(batch.events); }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogError("[BREAKTHROUGH_EVENTS_PRESENTATION_FAILED] " + exception);
            }
            lastEventSequence = Math.Max(lastEventSequence, batch.latestSequence);
        }

        private IEnumerator Post(
            string path,
            string json,
            string successMessage,
            Action onAccepted = null,
            Action<string> onRejected = null)
        {
            Response response = null;
            yield return Send("POST", path, string.IsNullOrEmpty(json) ? "{}" : json,
                value => response = value);
            if (response == null || !response.success)
            {
                hud?.ShowMessage("指令未送达，请确认本地突破战核心正在运行。", 4f);
                yield break;
            }
            BreakthroughCommandEnvelopeDto envelope = null;
            try { envelope = JsonUtility.FromJson<BreakthroughCommandEnvelopeDto>(response.body); }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogWarning("[BREAKTHROUGH_COMMAND_JSON_REJECTED] " + exception.Message);
            }
            if (envelope == null || !envelope.ok || envelope.result == null)
            {
                string message = envelope != null && envelope.error != null
                    ? envelope.error.message
                    : envelope != null ? envelope.message : string.Empty;
                hud?.ShowMessage(string.IsNullOrEmpty(message) ? "战斗核心返回了不兼容的指令结果。" : message, 4f);
                yield break;
            }
            if (!envelope.result.accepted)
            {
                onRejected?.Invoke(envelope.result.reason);
                hud?.ShowMessage(ActionRejectedMessage(envelope.result.reason), 4f);
                yield break;
            }
            if (string.Equals(path, "/restart", StringComparison.Ordinal))
            {
                if (envelope.snapshot == null
                    || !TryApplyAuthoritativeSnapshot(envelope.snapshot, "restart-response"))
                {
                    hud?.ShowMessage("重开响应缺少有效的新战斗状态，已拒绝切换。", 4f);
                    yield break;
                }
            }
            onAccepted?.Invoke();
            if (!string.IsNullOrEmpty(successMessage)) hud?.ShowMessage(successMessage);
        }

        private bool TryApplyAuthoritativeSnapshot(
            BreakthroughGameplaySnapshotDto candidate,
            string source)
        {
            if (candidate == null) return false;
            if (!mapBinding.Matches(
                    candidate.mapId,
                    candidate.layoutId,
                    candidate.mapLayoutVersion,
                    candidate.contentHash,
                    out string mismatch)
                || !string.Equals(candidate.modeId, mapBinding.Definition.modeId, StringComparison.Ordinal))
            {
                connected = false;
                UnityEngine.Debug.LogError("[BREAKTHROUGH_LAYOUT_MISMATCH] " + mismatch
                    + " mode=" + candidate.modeId + " source=" + source);
                hud?.ApplySnapshot(null, false, "地图或规则版本不匹配，已停止接入。" );
                return false;
            }
            if (!IdentityMatches(
                    candidate.protocolVersion,
                    candidate.modeId,
                    candidate.mapId,
                    candidate.layoutId,
                    candidate.mapLayoutVersion,
                    candidate.contentHash,
                    candidate.mapHash,
                    candidate.configId,
                    candidate.configVersion,
                    candidate.rulesBuildId,
                    candidate.rulesBuildHash,
                    candidate.bundleId,
                    candidate.bundleHash,
                    out string identityMismatch))
            {
                connected = false;
                identityValidated = false;
                UnityEngine.Debug.LogError("[BREAKTHROUGH_SNAPSHOT_IDENTITY_REJECTED] "
                    + identityMismatch + " source=" + source);
                WriteBridgeRuntimeEvidence("REJECTED", identityMismatch);
                hud?.ApplySnapshot(null, false, "战斗快照版本不匹配，已停止接入。" );
                return false;
            }

            bool matchChanged = snapshot == null
                || !string.Equals(snapshot.matchId, candidate.matchId, StringComparison.Ordinal);
            if (matchChanged)
            {
                authorityGeneration += 1;
                lastEventSequence = 0;
                UnityEngine.Debug.Log("[BREAKTHROUGH_MATCH_SWITCH] source=" + source
                    + " match=" + candidate.matchId + " generation=" + authorityGeneration);
            }
            if (!connected)
                UnityEngine.Debug.Log("[BREAKTHROUGH_BRIDGE_CONNECTED] match=" + candidate.matchId);
            connected = true;
            lastFailure = string.Empty;
            snapshot = candidate;
            try { presentation?.ApplySnapshot(snapshot); }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogError("[BREAKTHROUGH_PRESENTATION_FAILED] " + exception);
            }
            try { hud?.ApplySnapshot(snapshot, true, string.Empty); }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogError("[BREAKTHROUGH_HUD_FAILED] " + exception);
            }
            if (string.Equals(snapshot.phase, "RESULT", StringComparison.Ordinal)
                && !string.Equals(evidenceEndedMatchId, snapshot.matchId, StringComparison.Ordinal))
            {
                evidenceEndedMatchId = snapshot.matchId;
                if (evidenceResultHoldCoroutine != null) StopCoroutine(evidenceResultHoldCoroutine);
                evidenceResultHoldCoroutine = StartCoroutine(
                    EndEvidenceAfterVisibleResultHold(snapshot.matchId));
            }
            return true;
        }

        /// <summary>
        /// Keeps the authoritative result page in the continuous recording for
        /// more than two seconds. This is evidence timing only: Simulation has
        /// already ended and no gameplay state is changed here.
        /// </summary>
        private IEnumerator EndEvidenceAfterVisibleResultHold(string matchId)
        {
            yield return new WaitForSecondsRealtime(2.25f);
            evidenceResultHoldCoroutine = null;
            if (snapshot == null
                || !string.Equals(snapshot.matchId, matchId, StringComparison.Ordinal)
                || !string.Equals(snapshot.phase, "RESULT", StringComparison.Ordinal))
                yield break;
            try { evidence?.EndContinuousRecording(); }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogError("[BREAKTHROUGH_EVIDENCE_RESULT_FAILED] " + exception);
            }
        }

        private bool IdentityMatches(
            int protocolVersion,
            string modeId,
            string mapId,
            string layoutId,
            string mapLayoutVersion,
            string contentHash,
            string mapHash,
            string configId,
            string configVersion,
            string rulesBuildId,
            string rulesBuildHash,
            string bundleId,
            string bundleHash,
            out string mismatch)
        {
            if (mapBinding == null || !mapBinding.IsReady)
            {
                mismatch = "MAP_BINDING_NOT_READY";
                return false;
            }
            var expected = mapBinding.Definition;
            if (protocolVersion != 1) mismatch = "protocolVersion expected=1 actual=" + protocolVersion;
            else if (!string.Equals(modeId, expected.modeId, StringComparison.Ordinal))
                mismatch = "modeId expected=" + expected.modeId + " actual=" + modeId;
            else if (!string.Equals(mapId, expected.mapId, StringComparison.Ordinal))
                mismatch = "mapId expected=" + expected.mapId + " actual=" + mapId;
            else if (!string.Equals(layoutId, expected.layoutId, StringComparison.Ordinal))
                mismatch = "layoutId expected=" + expected.layoutId + " actual=" + layoutId;
            else if (!string.Equals(mapLayoutVersion, expected.mapLayoutVersion, StringComparison.Ordinal))
                mismatch = "mapLayoutVersion expected=" + expected.mapLayoutVersion + " actual=" + mapLayoutVersion;
            else if (!string.Equals(contentHash, expected.contentHash, StringComparison.Ordinal))
                mismatch = "contentHash expected=" + expected.contentHash + " actual=" + contentHash;
            else if (!string.Equals(mapHash, expected.contentHash, StringComparison.Ordinal))
                mismatch = "mapHash expected=" + expected.contentHash + " actual=" + mapHash;
            else if (!string.Equals(configId, expectedConfigId, StringComparison.Ordinal))
                mismatch = "configId expected=" + expectedConfigId + " actual=" + configId;
            else if (!string.Equals(configVersion, expectedConfigVersion, StringComparison.Ordinal))
                mismatch = "configVersion expected=" + expectedConfigVersion + " actual=" + configVersion;
            else if (!string.Equals(rulesBuildId, expectedRulesBuildId, StringComparison.Ordinal))
                mismatch = "rulesBuildId expected=" + expectedRulesBuildId + " actual=" + rulesBuildId;
            else if (!string.Equals(rulesBuildHash, expectedRulesBuildHash, StringComparison.Ordinal))
                mismatch = "rulesBuildHash expected=" + expectedRulesBuildHash + " actual=" + rulesBuildHash;
            else if (!string.Equals(bundleId, expectedBundleId, StringComparison.Ordinal))
                mismatch = "bundleId expected=" + expectedBundleId + " actual=" + bundleId;
            else if (!string.Equals(bundleHash, expectedBundleHash, StringComparison.Ordinal))
                mismatch = "bundleHash expected=" + expectedBundleHash + " actual=" + bundleHash;
            else
            {
                mismatch = string.Empty;
                return true;
            }
            return false;
        }

        private void HandleWorldClick(Vector2 screenPoint)
        {
            if (worldCamera == null || coordinates == null || snapshot == null) return;
            bool rallySelecting = snapshot.rally != null
                && string.Equals(snapshot.rally.mode, "SELECTING_TARGET", StringComparison.OrdinalIgnoreCase);
            Ray ray = worldCamera.ScreenPointToRay(screenPoint);
            if (rallySelecting)
            {
                BreakthroughStructurePresenter structure = Physics.RaycastAll(ray, 300f)
                    .OrderBy(hit => hit.distance)
                    .Select(hit => hit.collider.GetComponentInParent<BreakthroughStructurePresenter>())
                    .FirstOrDefault(value => value != null);
                if (structure == null)
                {
                    hud?.ShowMessage("请选择防御塔或敌方指挥所。" );
                    return;
                }
                StartCoroutine(Post(
                    "/rally",
                    JsonUtility.ToJson(new BreakthroughRallyCommandDto { structureId = structure.structureId }),
                    "集结指令已发送，已出战部队将改变目标。"));
                return;
            }
            if (string.IsNullOrEmpty(snapshot.selectedRole)) return;
            if (groundSurface == null
                || !groundSurface.TryRaycastScreen(worldCamera, screenPoint, out RaycastHit hit, -1, false)
                || !coordinates.TryWorldToGameplay(hit.point, out BreakthroughPoint2Dto point))
            {
                hud?.ShowMessage("请点击可部署的地面区域。" );
                return;
            }
            BreakthroughDeploymentZoneStateDto zone = ClosestActiveZone(point);
            if (zone == null)
            {
                hud?.ShowMessage("请在高亮区域出兵。" );
                return;
            }
            commandSequence += 1;
            StartCoroutine(Post(
                "/deploy",
                JsonUtility.ToJson(new BreakthroughDeployCommandDto
                {
                    zoneId = zone.StableId,
                    position = point,
                    commandId = "tuanjie-breakthrough-ui:" + commandSequence
                }),
                "部队已出战并开始自动推进。",
                null,
                reason =>
                {
                    if (string.Equals(reason, "POSITION_BLOCKED", StringComparison.Ordinal))
                        presentation?.ShowDeploymentConflict(zone.StableId, point);
                }));
        }

        private BreakthroughDeploymentZoneStateDto ClosestActiveZone(BreakthroughPoint2Dto point)
        {
            return (snapshot.activeDeploymentZones ?? Array.Empty<BreakthroughDeploymentZoneStateDto>())
                .Where(zone => zone != null && zone.center != null)
                .Select(zone => new
                {
                    Zone = zone,
                    Distance = Mathf.Sqrt(
                        Mathf.Pow(zone.center.x - point.x, 2f)
                        + Mathf.Pow(zone.center.y - point.y, 2f))
                })
                .Where(value => value.Distance <= value.Zone.EffectivePlacementRadius)
                .OrderBy(value => value.Distance)
                .Select(value => value.Zone)
                .FirstOrDefault();
        }

        private IEnumerator Send(string method, string path, string json, Action<Response> completed)
        {
#if UNITY_WEBGL
            yield return SendUnityLoopback(method, path, json, completed);
#else
            // The existing NO328 production runtime proved that UnityWebRequest
            // may inherit a proxy or reuse a poisoned keep-alive connection on
            // Windows. Each loopback operation therefore uses an isolated,
            // no-proxy, connection-close transport. POST is never retried.
            yield return SendIsolatedLoopback(method, path, json, completed);
#endif
        }

#if !UNITY_WEBGL
        private IEnumerator SendIsolatedLoopback(
            string method,
            string path,
            string json,
            Action<Response> completed)
        {
            HttpClientHandler handler = null;
            HttpClient client = null;
            HttpRequestMessage request = null;
            Task<HttpResponseMessage> sendTask = null;
            try
            {
                handler = new HttpClientHandler { UseProxy = false };
                client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(10) };
                request = new HttpRequestMessage(new HttpMethod(method), bridgeBaseUrl + path);
                request.Headers.ConnectionClose = true;
                if (string.Equals(method, "POST", StringComparison.Ordinal))
                    request.Content = new StringContent(json ?? "{}", Encoding.UTF8, "application/json");
                sendTask = client.SendAsync(request);
            }
            catch (Exception exception)
            {
                request?.Dispose();
                client?.Dispose();
                completed(new Response { error = exception.Message, body = string.Empty });
                yield break;
            }

            try
            {
                while (!sendTask.IsCompleted) yield return null;
                if (sendTask.IsCanceled || sendTask.IsFaulted)
                {
                    completed(new Response
                    {
                        error = sendTask.Exception != null
                            ? sendTask.Exception.GetBaseException().Message
                            : "Isolated loopback request cancelled.",
                        body = string.Empty
                    });
                    yield break;
                }
                using (HttpResponseMessage response = sendTask.Result)
                {
                    Task<string> readTask = response.Content.ReadAsStringAsync();
                    while (!readTask.IsCompleted) yield return null;
                    string body = readTask.IsCanceled || readTask.IsFaulted
                        ? string.Empty
                        : readTask.Result;
                    completed(new Response
                    {
                        success = response.IsSuccessStatusCode,
                        statusCode = (long)response.StatusCode,
                        error = response.IsSuccessStatusCode ? string.Empty : response.ReasonPhrase,
                        body = body
                    });
                }
            }
            finally
            {
                request?.Dispose();
                client?.Dispose();
            }
        }
#endif

        private IEnumerator SendUnityLoopback(
            string method,
            string path,
            string json,
            Action<Response> completed)
        {
            using (var request = new UnityWebRequest(bridgeBaseUrl + path, method))
            {
                request.downloadHandler = new DownloadHandlerBuffer();
                if (string.Equals(method, "POST", StringComparison.Ordinal))
                {
                    request.uploadHandler = new UploadHandlerRaw(
                        Encoding.UTF8.GetBytes(json ?? "{}"));
                    request.SetRequestHeader("Content-Type", "application/json; charset=utf-8");
                }
                request.timeout = 8;
                yield return request.SendWebRequest();
                completed(new Response
                {
                    success = request.result == UnityWebRequest.Result.Success,
                    statusCode = request.responseCode,
                    error = request.error,
                    body = request.downloadHandler != null ? request.downloadHandler.text : string.Empty
                });
            }
        }

        private static string ActionRejectedMessage(string reason)
        {
            switch (reason)
            {
                case "NOT_COMBAT": return "战斗尚未开始，当前不能出兵。";
                case "NOT_ACTIVE": return "当前阶段不能执行该操作。";
                case "NO_ROLE_SELECTED": return "请先选择一种部队。";
                case "ROLE_EXHAUSTED": return "该兵种已全部出战。";
                case "INVALID_ZONE": return "该出兵区当前不可用。";
                case "OUTSIDE_DEPLOYMENT_ZONE": return "请在高亮出兵区内部投放。";
                case "INVALID_POSITION": return "该地面位置不可部署。";
                case "POSITION_BLOCKED": return "这里被占用了，请点击高亮出兵区内另一处。";
                case "DUPLICATE_COMMAND": return "这条出兵指令已经处理过。";
                case "UNREACHABLE_ATTACK_STATION": return "当前部队无法抵达合法攻击位置。";
                case "NO_DEPLOYED_SQUADS": return "请先派出至少一支部队。";
                case "RALLY_ALREADY_USED": return "本场集结次数已经用完。";
                case "RALLY_NOT_SELECTED": return "请先点击集结，再选择目标。";
                case "TARGET_DESTROYED": return "该目标已经被摧毁。";
                case "NO_SQUAD_ACCEPTED": return "当前没有部队能够接受该集结目标。";
                default: return "当前操作未被战斗核心接受。";
            }
        }

        private void BeginAcceptedRunEvidence()
        {
            if (evidence == null) return;
            try
            {
                if (!evidenceProfilePrepared)
                {
                    evidenceRunSequence += 1;
                    ConfigureEvidenceProfile(evidenceRunSequence);
                }
                evidenceProfilePrepared = false;
                evidenceEndedMatchId = string.Empty;
                evidence.BeginContinuousRecording();
            }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogError("[BREAKTHROUGH_EVIDENCE_BEGIN_FAILED] " + exception);
            }
        }

        private void ResetEvidenceForRestart()
        {
            if (evidence == null) return;
            try
            {
                if (evidenceResultHoldCoroutine != null)
                {
                    StopCoroutine(evidenceResultHoldCoroutine);
                    evidenceResultHoldCoroutine = null;
                }
                // An interrupted run keeps its own incomplete metrics. A completed
                // run is never overwritten: the reset manifest is written under
                // the next run's profile before the next accepted /start.
                if (evidence.IsRecording) evidence.ResetRun();
                evidenceRunSequence += 1;
                ConfigureEvidenceProfile(evidenceRunSequence);
                evidenceProfilePrepared = true;
                evidence.ResetRun();
            }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogError("[BREAKTHROUGH_EVIDENCE_RESET_FAILED] " + exception);
            }
        }

        private void ConfigureEvidenceProfile(int oneBasedRun)
        {
            int candidate = Mathf.Max(1, oneBasedRun);
            string directory = evidence != null ? evidence.EvidenceDirectory : string.Empty;
            if (!string.IsNullOrEmpty(directory))
            {
                candidate = Mathf.Max(candidate, HighestExistingEvidenceRun(directory) + 1);
                while (EvidenceProfileExists(directory, candidate)) candidate += 1;
            }
            evidenceRunSequence = candidate;
            string suffix = candidate.ToString("00");
            evidence.ConfigureOutputProfile(
                "NO328_CORE_STATION_LIVENESS_FIX_真实连续流程_" + suffix + ".avi",
                "NO328_CORE_STATION_LIVENESS_FIX_WINDOWS_RUNTIME_METRICS_" + suffix + ".json");
            UnityEngine.Debug.Log("[BREAKTHROUGH_EVIDENCE_PROFILE_RESERVED] run=" + candidate);
        }

        private static bool EvidenceProfileExists(string directory, int oneBasedRun)
        {
            string suffix = Mathf.Max(1, oneBasedRun).ToString("00");
            return File.Exists(Path.Combine(
                       directory,
                       "NO328_CORE_STATION_LIVENESS_FIX_真实连续流程_" + suffix + ".avi"))
                   || File.Exists(Path.Combine(
                       directory,
                       "NO328_CORE_STATION_LIVENESS_FIX_WINDOWS_RUNTIME_METRICS_" + suffix + ".json"));
        }

        private static int HighestExistingEvidenceRun(string directory)
        {
            if (!Directory.Exists(directory)) return 0;
            const string videoPrefix = "NO328_CORE_STATION_LIVENESS_FIX_真实连续流程_";
            const string metricsPrefix = "NO328_CORE_STATION_LIVENESS_FIX_WINDOWS_RUNTIME_METRICS_";
            int highest = 0;
            foreach (string path in Directory.GetFiles(directory, "NO328_CORE_STATION_LIVENESS_FIX_*.*"))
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

        private void TryLaunchSidecar()
        {
#if !UNITY_WEBGL
            if (!autoLaunchWindowsSidecar) return;
            sidecarLaunchAttempted = true;
            // Node binds the loopback port during startup. Delaying the first
            // health request makes EADDRINUSE deterministic instead of racing an
            // already-running service on the same port.
            sidecarHealthNotBefore = Time.realtimeSinceStartup + 0.75f;
            try
            {
                string root = Application.isEditor
                    ? Path.GetFullPath(Path.Combine(Application.dataPath, "..", ".."))
                    : Path.GetDirectoryName(Application.dataPath);
                string bundle = Application.isEditor
                    ? Path.Combine(root, "dist-breakthrough-bridge", "no328-breakthrough-gameplay-host.mjs")
                    : Path.Combine(root ?? string.Empty, "GameplayBridge", "no328-breakthrough-gameplay-host.mjs");
                if (!File.Exists(bundle))
                {
                    UnityEngine.Debug.LogWarning("[BREAKTHROUGH_SIDECAR_MISSING] " + bundle);
                    return;
                }
                sidecarBundlePath = Path.GetFullPath(bundle);
                sidecarBundleFileSha256 = FileSha256(bundle);
                string computedBundleHash = "sha256:" + sidecarBundleFileSha256;
                if (string.IsNullOrEmpty(expectedConfigId)
                    || string.IsNullOrEmpty(expectedConfigVersion)
                    || string.IsNullOrEmpty(expectedRulesBuildId)
                    || string.IsNullOrEmpty(expectedRulesBuildHash)
                    || string.IsNullOrEmpty(expectedBundleId)
                    || string.IsNullOrEmpty(expectedBundleHash)
                    || !string.Equals(
                        sidecarBundleFileSha256,
                        expectedBundleFileSha256,
                        StringComparison.OrdinalIgnoreCase)
                    || !string.Equals(computedBundleHash, expectedBundleHash, StringComparison.Ordinal))
                {
                    identityValidated = false;
                    connected = false;
                    string detail = "Packaged sidecar identity is incomplete or its bytes do not match the scene handshake."
                        + " computed=" + computedBundleHash + " expected=" + expectedBundleHash;
                    UnityEngine.Debug.LogError("[BREAKTHROUGH_PACKAGED_SIDECAR_REJECTED] " + detail);
                    WriteBridgeRuntimeEvidence("REJECTED", detail);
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
                info.EnvironmentVariables["BREAKTHROUGH_BRIDGE_PORT"] = "4320";
                info.EnvironmentVariables["BREAKTHROUGH_MAP_LAYOUT_ID"] = mapBinding.Definition.layoutId;
                info.EnvironmentVariables["BREAKTHROUGH_MAP_HASH"] = mapBinding.Definition.contentHash;
                info.EnvironmentVariables["BREAKTHROUGH_RULES_CONFIG_ID"] = expectedConfigId;
                info.EnvironmentVariables["BREAKTHROUGH_RULES_CONFIG_VERSION"] = expectedConfigVersion;
                info.EnvironmentVariables["BREAKTHROUGH_RULES_BUILD_ID"] = expectedRulesBuildId;
                info.EnvironmentVariables["BREAKTHROUGH_RULES_BUILD_HASH"] = expectedRulesBuildHash;
                info.EnvironmentVariables["BREAKTHROUGH_BUNDLE_ID"] = expectedBundleId;
                info.EnvironmentVariables["BREAKTHROUGH_BUNDLE_HASH"] = expectedBundleHash;
                ownedSidecar = Process.Start(info);
                if (ownedSidecar != null)
                {
                    UnityEngine.Debug.Log("[BREAKTHROUGH_SIDECAR_STARTED] pid=" + ownedSidecar.Id);
                    WriteBridgeRuntimeEvidence("LAUNCHED", "Owned sidecar process started; awaiting health identity.");
                }
            }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogWarning("[BREAKTHROUGH_SIDECAR_START_FAILED] " + exception.Message);
                WriteBridgeRuntimeEvidence("LAUNCH_FAILED", exception.Message);
            }
#endif
        }

        private bool OwnedSidecarIsViable(out string failure)
        {
#if !UNITY_WEBGL
            if (!autoLaunchWindowsSidecar)
            {
                failure = string.Empty;
                return true;
            }
            if (!sidecarLaunchAttempted)
            {
                failure = "OWNED_SIDECAR_NOT_LAUNCHED";
                return false;
            }
            if (ownedSidecar == null)
            {
                failure = "OWNED_SIDECAR_PROCESS_MISSING";
                return false;
            }
            try
            {
                ownedSidecar.Refresh();
                if (ownedSidecar.HasExited)
                {
                    failure = "OWNED_SIDECAR_EXITED exitCode=" + ownedSidecar.ExitCode;
                    return false;
                }
            }
            catch (Exception exception)
            {
                failure = "OWNED_SIDECAR_STATUS_ERROR " + exception.Message;
                return false;
            }
#endif
            failure = string.Empty;
            return true;
        }

        private void RejectOwnedSidecar(string failure)
        {
            connected = false;
            identityValidated = false;
            if (!string.Equals(lastIdentityFailure, failure, StringComparison.Ordinal))
            {
                lastIdentityFailure = failure;
                UnityEngine.Debug.LogError("[BREAKTHROUGH_OWNED_SIDECAR_REJECTED] " + failure);
                WriteBridgeRuntimeEvidence("REJECTED", failure);
            }
            hud?.ApplySnapshot(null, false, "本地突破战核心未能独占启动，已拒绝连接旧服务。");
        }

        private void WriteBridgeRuntimeEvidence(string status, string detail)
        {
            try
            {
                string directory = evidence != null ? evidence.EvidenceDirectory : string.Empty;
                if (string.IsNullOrEmpty(directory))
                    directory = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "Evidence"));
                Directory.CreateDirectory(directory);
                int processId = 0;
                bool processExited = false;
                int exitCode = -1;
#if !UNITY_WEBGL
                if (ownedSidecar != null)
                {
                    processId = ownedSidecar.Id;
                    processExited = ownedSidecar.HasExited;
                    if (processExited) exitCode = ownedSidecar.ExitCode;
                }
#endif
                var document = new BridgeRuntimeEvidence
                {
                    generatedAtUtc = DateTime.UtcNow.ToString("O"),
                    identityStatus = status,
                    detail = detail ?? string.Empty,
                    bridgeBaseUrl = bridgeBaseUrl,
                    bundlePath = sidecarBundlePath,
                    bundleFileSha256 = sidecarBundleFileSha256,
                    ownedProcessId = processId,
                    ownedProcessExited = processExited,
                    ownedProcessExitCode = exitCode,
                    expectedConfigId = expectedConfigId,
                    expectedConfigVersion = expectedConfigVersion,
                    expectedRulesBuildId = expectedRulesBuildId,
                    expectedRulesBuildHash = expectedRulesBuildHash,
                    expectedBundleId = expectedBundleId,
                    expectedBundleHash = expectedBundleHash,
                    expectedMapHash = mapBinding != null && mapBinding.Definition != null
                        ? mapBinding.Definition.contentHash
                        : string.Empty,
                    actualConfigId = lastHealth != null ? lastHealth.configId : string.Empty,
                    actualConfigVersion = lastHealth != null ? lastHealth.configVersion : string.Empty,
                    actualRulesBuildId = lastHealth != null ? lastHealth.rulesBuildId : string.Empty,
                    actualRulesBuildHash = lastHealth != null ? lastHealth.rulesBuildHash : string.Empty,
                    actualBundleId = lastHealth != null ? lastHealth.bundleId : string.Empty,
                    actualBundleHash = lastHealth != null ? lastHealth.bundleHash : string.Empty,
                    actualMapHash = lastHealth != null ? lastHealth.mapHash : string.Empty
                };
                File.WriteAllText(
                    Path.Combine(directory, "NO328_BREAKTHROUGH_BRIDGE_RUNTIME.json"),
                    JsonUtility.ToJson(document, true),
                    new UTF8Encoding(false));
            }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogWarning("[BREAKTHROUGH_BRIDGE_EVIDENCE_FAILED] " + exception.Message);
            }
        }

        private static string FileSha256(string path)
        {
            using (SHA256 sha = SHA256.Create())
            using (FileStream stream = File.OpenRead(path))
                return BitConverter.ToString(sha.ComputeHash(stream))
                    .Replace("-", string.Empty)
                    .ToLowerInvariant();
        }
    }
}
