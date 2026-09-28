using System;
using System.Collections;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
#if !UNITY_WEBGL
using System.Net.Http;
using System.Threading.Tasks;
#endif
using StrategyDefense.NO328;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.Networking;

namespace StrategyDefense.G45
{
    public sealed class G45GameplayBridgeClient : MonoBehaviour
    {
        private sealed class LoopbackResponse
        {
            public bool success;
            public long statusCode;
            public string error;
            public string body;
        }

#if !UNITY_WEBGL
        private static readonly HttpClient DirectLoopbackClient = CreateDirectLoopbackClient();
#endif

        public string bridgeBaseUrl = "http://127.0.0.1:4319";
        [Range(0.05f, 1f)] public float pollInterval = 0.1f;
        public bool autoLaunchWindowsSidecar = true;
        [Tooltip("Optional layout selector forwarded to the sidecar as G45_MAP_LAYOUT_ID. Empty preserves legacy startup.")]
        public string mapLayoutId = string.Empty;
        public Camera worldCamera;
        public G45MapCoordinateAdapter coordinates;
        [Tooltip("Optional canonical map loader. When assigned, snapshots must match its mapId/layoutId/layoutVersion/contentHash handshake.")]
        public NO328MapGameplayDefinitionLoader no328MapDefinition;
        [Tooltip("Optional strict NO328 ground picker. When assigned, deployment never falls back to other colliders.")]
        public NO328GroundSurfaceRaycaster no328GroundSurface;
        public G45PresentationController presentation;
        public G45ChineseHud hud;
        public G45CameraController cameraController;
        public G45RuntimeEvidence evidence;

        private Process sidecarProcess;
        private bool connected;
        private bool polling;
        private long lastEventSequence;
        private int directionPairIndex = 3;
        private int commandSequence;
        private G45GameplaySnapshotDto snapshot;
        private string lastSnapshotFailure = string.Empty;
        private bool useIsolatedGetTransport;

        private static readonly string[,] DirectionPairs =
        {
            { "NORTH_RALLY", "EAST_RALLY" },
            { "EAST_RALLY", "SOUTH_RALLY" },
            { "SOUTH_RALLY", "WEST_RALLY" },
            { "WEST_RALLY", "NORTH_RALLY" }
        };

        public bool Connected => connected;
        public G45GameplaySnapshotDto Snapshot => snapshot;

        /// <summary>
        /// Acceptance-only entry point. It deliberately projects the authoritative
        /// gameplay coordinate into the live camera and then uses the exact same
        /// raycast/HandleWorldClick path as a player click. It never posts a command
        /// directly and is unavailable unless the explicit command-line flag exists.
        /// </summary>
        public bool AcceptanceClickGameplayPoint(float gameX, float gameY)
        {
            if (!AutomatedAcceptanceRequested() || worldCamera == null || coordinates == null) return false;
            Vector3 world = coordinates.GameplayToWorld(gameX, gameY);
            return AcceptanceClickWorld(world + Vector3.up * 0.08f);
        }

        /// <summary>
        /// Acceptance-only objective click. The screen point targets the real
        /// objective collider, and HandleWorldClick still decides whether the click
        /// is legal for the current snapshot mode.
        /// </summary>
        public bool AcceptanceClickObjective(string objectiveId)
        {
            if (!AutomatedAcceptanceRequested() || presentation == null) return false;
            G45ObjectivePresenter objective = presentation.FindObjective(objectiveId);
            if (objective == null) return false;
            return AcceptanceClickWorld(objective.transform.position + Vector3.up * 1.75f);
        }

        private void Awake()
        {
            if (worldCamera == null) worldCamera = Camera.main;
            if (presentation == null) presentation = GetComponent<G45PresentationController>();
            if (hud == null) hud = GetComponent<G45ChineseHud>();
            if (cameraController == null && worldCamera != null) cameraController = worldCamera.GetComponent<G45CameraController>();
            if (coordinates is NO328MapCoordinateAdapter no328Coordinates)
            {
                if (no328MapDefinition == null) no328MapDefinition = no328Coordinates.definitionLoader;
                if (no328GroundSurface == null) no328GroundSurface = no328Coordinates.groundSurface;
                if (presentation != null) presentation.useSnapshotMapLayout = true;
            }
            // Tuanjie 1.10's Mono HttpClient can accumulate broken loopback
            // keep-alive connections under sustained Windows runtime capture.
            // NO328 therefore uses isolated, no-proxy, connection-close GETs;
            // legacy scenes preserve their existing direct transport.
            useIsolatedGetTransport = no328MapDefinition != null;
            BindHud();
        }

        private void Start()
        {
            if (no328MapDefinition != null)
                StartCoroutine(LaunchSidecarAfterMapDefinition());
            else
                TryLaunchSidecar();
            StartCoroutine(PollLoop());
        }

        private void Update()
        {
            if (cameraController == null || snapshot == null || snapshot.halfPhase != "COMBAT") return;
            if (!cameraController.TryConsumeWorldClick(out Vector2 screenPoint)) return;
            if (EventSystem.current != null && EventSystem.current.IsPointerOverGameObject()) return;
            HandleWorldClick(screenPoint);
        }

        private void OnApplicationQuit()
        {
#if !UNITY_WEBGL
            try
            {
                if (sidecarProcess != null && !sidecarProcess.HasExited) sidecarProcess.Kill();
            }
            catch
            {
                // A pre-existing bridge may own the port; never make shutdown fatal.
            }
#endif
        }

        private void BindHud()
        {
            if (hud == null) return;
            hud.OnStartAttack = () =>
            {
                if (evidence != null) evidence.BeginContinuousRecording();
                StartCoroutine(Post("/start", "{}", "进攻已经开始。选择兵种后点击高亮区域。"));
            };
            hud.OnChangeDirection = CycleDirection;
            hud.OnRoleSelected = role => StartCoroutine(Post(
                "/select-role",
                JsonUtility.ToJson(new G45RoleCommandDto { role = role }),
                "已选择部队，点击高亮出兵区。"));
            hud.OnBeginRally = () => StartCoroutine(Post("/begin-rally", "{}", "请选择新的集结目标。"));
            hud.OnCancel = () => StartCoroutine(Post("/cancel", "{}", "已取消当前操作。"));
            hud.OnRestart = RestartCurrentDirection;
            hud.OnReturnHome = () => cameraController?.ReturnHome();
            hud.OnOverview = () => cameraController?.ShowOverview();
        }

        private IEnumerator PollLoop()
        {
            while (true)
            {
                if (!polling)
                {
                    polling = true;
                    yield return GetSnapshot();
                    if (connected) yield return GetEvents();
                    polling = false;
                }
                yield return new WaitForSecondsRealtime(pollInterval);
            }
        }

        private IEnumerator GetSnapshot()
        {
            LoopbackResponse response = null;
            yield return SendLoopback("GET", "/snapshot", null, value => response = value);
            if (response == null || !response.success)
            {
                string failure = response == null
                    ? "NO_RESPONSE"
                    : "code=" + response.statusCode + " error=" + response.error
                      + " body=" + SafeResponseBody(response.body);
                if (!string.Equals(lastSnapshotFailure, failure, StringComparison.Ordinal))
                {
                    lastSnapshotFailure = failure;
                    UnityEngine.Debug.LogWarning("[G45_BRIDGE_SNAPSHOT_FAILED] " + failure);
                }
                connected = false;
                hud?.ApplySnapshot(null, false, "正在连接本地战斗核心……");
                yield break;
            }
            G45SnapshotEnvelopeDto envelope = null;
            try
            {
                envelope = JsonUtility.FromJson<G45SnapshotEnvelopeDto>(response.body);
            }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogWarning("G45 snapshot JSON rejected: " + exception.Message);
            }
            if (envelope == null || !envelope.ok || envelope.snapshot == null)
            {
                string failure = "INVALID_ENVELOPE body=" + SafeResponseBody(response.body);
                if (!string.Equals(lastSnapshotFailure, failure, StringComparison.Ordinal))
                {
                    lastSnapshotFailure = failure;
                    UnityEngine.Debug.LogWarning("[G45_BRIDGE_SNAPSHOT_FAILED] " + failure);
                }
                connected = false;
                hud?.ApplySnapshot(null, false, "战斗状态格式不兼容。请重新启动。" );
                yield break;
            }
            if (!ValidateMapHandshake(envelope.snapshot, out string layoutFailure))
            {
                string failure = "LAYOUT_HANDSHAKE_REJECTED " + layoutFailure;
                if (!string.Equals(lastSnapshotFailure, failure, StringComparison.Ordinal))
                {
                    lastSnapshotFailure = failure;
                    UnityEngine.Debug.LogError("[G45_BRIDGE_LAYOUT_MISMATCH] " + layoutFailure);
                }
                connected = false;
                hud?.ApplySnapshot(null, false, "地图版本不匹配，已停止接入战斗状态。" );
                yield break;
            }
            if (!connected)
            {
                UnityEngine.Debug.Log("[G45_BRIDGE_CONNECTED] " + bridgeBaseUrl
                    + " match=" + envelope.snapshot.matchId);
            }
            lastSnapshotFailure = string.Empty;
            connected = true;
            if (snapshot != null && !string.Equals(snapshot.matchId, envelope.snapshot.matchId, StringComparison.Ordinal))
            {
                // A sidecar restart is a new authoritative match. Event sequence
                // numbers restart too, so never carry the old cursor across it.
                lastEventSequence = 0;
            }
            snapshot = envelope.snapshot;
            try
            {
                presentation?.ApplySnapshot(snapshot);
            }
            catch (Exception exception)
            {
                // Rendering is downstream of the authoritative snapshot. A
                // presentation failure must not strand gameplay on an old tick.
                UnityEngine.Debug.LogError("[G45_PRESENTATION_SNAPSHOT_FAILED] "
                    + exception);
            }
            try
            {
                hud?.ApplySnapshot(snapshot, true, string.Empty);
            }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogError("[G45_HUD_SNAPSHOT_FAILED] " + exception);
            }
            if (snapshot.halfPhase == "RESULT")
            {
                try
                {
                    evidence?.EndContinuousRecording();
                }
                catch (Exception exception)
                {
                    UnityEngine.Debug.LogError("[G45_EVIDENCE_RESULT_FAILED] " + exception);
                }
            }
        }

        private bool ValidateMapHandshake(G45GameplaySnapshotDto candidate, out string mismatch)
        {
            if (no328MapDefinition == null)
            {
                mismatch = string.Empty;
                return true;
            }
            return no328MapDefinition.MatchesLayout(
                candidate.mapId,
                candidate.layoutId,
                candidate.layoutVersion,
                candidate.contentHash,
                out mismatch);
        }

        private IEnumerator GetEvents()
        {
            LoopbackResponse response = null;
            yield return SendLoopback(
                "GET",
                "/events?after=" + lastEventSequence,
                null,
                value => response = value);
            if (response == null || !response.success) yield break;
            G45EventEnvelopeDto envelope = null;
            try
            {
                envelope = JsonUtility.FromJson<G45EventEnvelopeDto>(response.body);
            }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogWarning("G45 event JSON rejected: " + exception.Message);
            }
            if (envelope == null || !envelope.ok) yield break;
            G45EventBatchDto batch = envelope.eventBatch ?? envelope.events;
            if (batch == null) yield break;
            try
            {
                presentation?.ApplyEvents(batch.events);
            }
            catch (Exception exception)
            {
                // Events are cosmetic only. Keep snapshots polling if one VFX or
                // audio event cannot be presented.
                UnityEngine.Debug.LogError("[G45_PRESENTATION_EVENTS_FAILED] "
                    + exception);
            }
            lastEventSequence = Math.Max(lastEventSequence, batch.latestSequence);
        }

        private IEnumerator Post(string path, string json, string acceptedMessage)
        {
            LoopbackResponse response = null;
            yield return SendLoopback(
                "POST",
                path,
                string.IsNullOrEmpty(json) ? "{}" : json,
                value => response = value);
            if (response == null || !response.success)
            {
                UnityEngine.Debug.LogWarning("[G45_BRIDGE_POST_FAILED] path=" + path
                    + " code=" + (response == null ? -1 : response.statusCode)
                    + " error=" + (response == null ? "NO_RESPONSE" : response.error)
                    + " body=" + SafeResponseBody(response == null ? null : response.body));
                hud?.ShowMessage("指令未送达，请确认本地战斗核心正在运行。" );
                yield break;
            }
            bool ok = true;
            try
            {
                G45CommandEnvelopeDto commandResponse = JsonUtility.FromJson<G45CommandEnvelopeDto>(response.body);
                ok = commandResponse == null || commandResponse.ok;
                if (!ok && !string.IsNullOrEmpty(commandResponse.message))
                    hud?.ShowMessage(commandResponse.message);
            }
            catch
            {
                ok = response.statusCode >= 200 && response.statusCode < 300;
            }
            if (ok && !string.IsNullOrEmpty(acceptedMessage)) hud?.ShowMessage(acceptedMessage);
        }

        private void HandleWorldClick(Vector2 screenPoint)
        {
            if (worldCamera == null || coordinates == null) return;
            Ray ray = worldCamera.ScreenPointToRay(screenPoint);

            // Preserve the legacy all-collider path exactly when no strict NO328
            // ground adapter is assigned. New map scenes opt in explicitly.
            RaycastHit[] legacyHits = null;
            if (no328GroundSurface == null)
            {
                legacyHits = Physics.RaycastAll(ray, 250f)
                    .OrderBy(item => item.distance)
                    .ToArray();
                if (legacyHits.Length == 0)
                {
                    hud?.ShowMessage("这个位置不能出兵。" );
                    return;
                }
            }

            if (snapshot.deployment != null && snapshot.deployment.mode == "RALLY_TARGET")
            {
                RaycastHit[] objectiveHits = legacyHits ?? Physics.RaycastAll(ray, 250f)
                    .OrderBy(item => item.distance)
                    .ToArray();
                G45ObjectivePresenter objective = objectiveHits
                    .Select(item => item.collider.GetComponentInParent<G45ObjectivePresenter>())
                    .FirstOrDefault(item => item != null);
                if (objective == null)
                {
                    hud?.ShowMessage("请选择兵营、工坊、粮仓或指挥所。" );
                    return;
                }
                StartCoroutine(Post(
                    "/rally",
                    JsonUtility.ToJson(new G45RallyCommandDto { objectiveId = objective.objectiveId }),
                    "集结指令已发送，部队将重新规划路线。"));
                return;
            }

            if (snapshot.deployment == null || string.IsNullOrEmpty(snapshot.deployment.selectedRole)) return;
            RaycastHit placementHit;
            if (no328GroundSurface != null)
            {
                // Strict mode accepts only MeshCollider/TerrainCollider hits on the
                // dedicated Ground LayerMask. Never fall back to roofs, trees,
                // units, objective markers or any other visual collider.
                if (!no328GroundSurface.TryRaycastScreen(
                        worldCamera,
                        screenPoint,
                        out placementHit,
                        -1,
                        false))
                {
                    hud?.ShowMessage("请点击可部署的地面区域。" );
                    return;
                }
            }
            else
            {
                // Legacy G45 behavior: prefer Terrain but preserve its historical
                // nearest-collider fallback when the optional NO328 adapter is absent.
                RaycastHit terrainHit = legacyHits.FirstOrDefault(item => item.collider is TerrainCollider);
                placementHit = terrainHit.collider != null ? terrainHit : legacyHits[0];
            }
            G45PointDto point = coordinates.WorldToGameplay(placementHit.point);
            G45DeploymentZoneDto zone = ClosestActiveZone(point);
            if (zone == null)
            {
                hud?.ShowMessage("请在高亮区域出兵。" );
                return;
            }
            commandSequence += 1;
            var command = new G45DeployCommandDto
            {
                rallyId = zone.rallyId,
                position = point,
                commandId = "tuanjie-ui:" + commandSequence
            };
            StartCoroutine(Post("/deploy", JsonUtility.ToJson(command), "部队已出战并开始自动执行任务。"));
        }

        private bool AcceptanceClickWorld(Vector3 worldPoint)
        {
            Vector3 screen = worldCamera.WorldToScreenPoint(worldPoint);
            if (screen.z <= 0f) return false;
            HandleWorldClick(new Vector2(screen.x, screen.y));
            return true;
        }

        private static bool AutomatedAcceptanceRequested()
        {
            return Environment.GetCommandLineArgs().Any(argument =>
                string.Equals(argument, "-g45AutomatedAcceptance", StringComparison.OrdinalIgnoreCase)
                || string.Equals(argument, "-no328AutomatedAcceptance", StringComparison.OrdinalIgnoreCase));
        }

        private IEnumerator SendLoopback(
            string method,
            string path,
            string json,
            Action<LoopbackResponse> completed)
        {
#if UNITY_WEBGL
            yield return SendUnityLoopback(method, path, json, completed);
#else
            if (useIsolatedGetTransport
                && string.Equals(method, "GET", StringComparison.Ordinal))
            {
                yield return SendIsolatedDirectGet(path, completed);
                yield break;
            }
            Task<HttpResponseMessage> sendTask = null;
            StringContent content = null;
            try
            {
                if (string.Equals(method, "POST", StringComparison.Ordinal))
                {
                    content = new StringContent(json ?? "{}", Encoding.UTF8, "application/json");
                    sendTask = DirectLoopbackClient.PostAsync(bridgeBaseUrl + path, content);
                }
                else
                {
                    sendTask = DirectLoopbackClient.GetAsync(bridgeBaseUrl + path);
                }
            }
            catch (Exception exception)
            {
                content?.Dispose();
                completed(new LoopbackResponse { error = exception.Message, body = string.Empty });
                yield break;
            }
            while (!sendTask.IsCompleted) yield return null;
            content?.Dispose();
            if (sendTask.IsCanceled || sendTask.IsFaulted)
            {
                completed(new LoopbackResponse
                {
                    error = sendTask.Exception != null
                        ? sendTask.Exception.GetBaseException().Message
                        : "Loopback request cancelled.",
                    body = string.Empty
                });
                yield break;
            }
            using (HttpResponseMessage httpResponse = sendTask.Result)
            {
                Task<string> readTask = httpResponse.Content.ReadAsStringAsync();
                while (!readTask.IsCompleted) yield return null;
                string responseBody = readTask.IsCanceled || readTask.IsFaulted ? string.Empty : readTask.Result;
                completed(new LoopbackResponse
                {
                    success = httpResponse.IsSuccessStatusCode,
                    statusCode = (long)httpResponse.StatusCode,
                    error = httpResponse.IsSuccessStatusCode ? string.Empty : httpResponse.ReasonPhrase,
                    body = responseBody
                });
            }
#endif
        }

#if !UNITY_WEBGL
        private IEnumerator SendIsolatedDirectGet(
            string path,
            Action<LoopbackResponse> completed)
        {
            HttpClientHandler handler = null;
            HttpClient client = null;
            HttpRequestMessage request = null;
            Task<HttpResponseMessage> sendTask = null;
            try
            {
                handler = new HttpClientHandler { UseProxy = false };
                client = new HttpClient(handler)
                {
                    Timeout = TimeSpan.FromSeconds(10)
                };
                request = new HttpRequestMessage(
                    HttpMethod.Get,
                    bridgeBaseUrl + path);
                request.Headers.ConnectionClose = true;
                sendTask = client.SendAsync(request);
            }
            catch (Exception exception)
            {
                request?.Dispose();
                client?.Dispose();
                handler?.Dispose();
                completed(new LoopbackResponse
                {
                    error = exception.Message,
                    body = string.Empty
                });
                yield break;
            }

            try
            {
                while (!sendTask.IsCompleted) yield return null;
                if (sendTask.IsCanceled || sendTask.IsFaulted)
                {
                    completed(new LoopbackResponse
                    {
                        error = sendTask.Exception != null
                            ? sendTask.Exception.GetBaseException().Message
                            : "Isolated loopback GET cancelled.",
                        body = string.Empty
                    });
                    yield break;
                }

                using (HttpResponseMessage response = sendTask.Result)
                {
                    Task<string> readTask = response.Content.ReadAsStringAsync();
                    while (!readTask.IsCompleted) yield return null;
                    string responseBody = readTask.IsCanceled || readTask.IsFaulted
                        ? string.Empty
                        : readTask.Result;
                    completed(new LoopbackResponse
                    {
                        success = response.IsSuccessStatusCode,
                        statusCode = (long)response.StatusCode,
                        error = response.IsSuccessStatusCode
                            ? string.Empty
                            : response.ReasonPhrase,
                        body = responseBody
                    });
                }
            }
            finally
            {
                request?.Dispose();
                client?.Dispose();
                handler?.Dispose();
            }
        }
#endif

        private IEnumerator SendUnityLoopback(
            string method,
            string path,
            string json,
            Action<LoopbackResponse> completed)
        {
            byte[] bodyBytes = Encoding.UTF8.GetBytes(string.IsNullOrEmpty(json) ? "{}" : json);
            using (var request = new UnityWebRequest(bridgeBaseUrl + path, method))
            {
                request.downloadHandler = new DownloadHandlerBuffer();
                if (string.Equals(method, "POST", StringComparison.Ordinal))
                {
                    request.uploadHandler = new UploadHandlerRaw(bodyBytes);
                    request.SetRequestHeader("Content-Type", "application/json; charset=utf-8");
                }
                request.timeout = 6;
                yield return request.SendWebRequest();
                completed(new LoopbackResponse
                {
                    success = request.result == UnityWebRequest.Result.Success,
                    statusCode = request.responseCode,
                    error = request.error,
                    body = request.downloadHandler != null
                        ? request.downloadHandler.text
                        : string.Empty
                });
            }
        }

#if !UNITY_WEBGL
        private static HttpClient CreateDirectLoopbackClient()
        {
            // Mono's handler throws if Proxy is assigned after UseProxy=false.
            // Disabling proxy resolution is sufficient for a loopback-only client.
            var handler = new HttpClientHandler { UseProxy = false };
            return new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(3) };
        }
#endif

        private static string SafeResponseBody(string value)
        {
            if (string.IsNullOrEmpty(value)) return "<empty>";
            string body = value.Replace('\r', ' ').Replace('\n', ' ');
            return body.Length <= 240 ? body : body.Substring(0, 240) + "…";
        }

        private G45DeploymentZoneDto ClosestActiveZone(G45PointDto point)
        {
            if (snapshot.activeDeploymentZones == null) return null;
            return snapshot.activeDeploymentZones
                .Where(item => item != null && item.center != null)
                .Select(item => new
                {
                    Zone = item,
                    Distance = Mathf.Sqrt(Mathf.Pow(point.x - item.center.x, 2f) + Mathf.Pow(point.y - item.center.y, 2f))
                })
                .Where(item => item.Distance <= item.Zone.radius)
                .OrderBy(item => item.Distance)
                .Select(item => item.Zone)
                .FirstOrDefault();
        }

        private void CycleDirection()
        {
            directionPairIndex = (directionPairIndex + 1) % DirectionPairs.GetLength(0);
            RestartWithPair(DirectionPairs[directionPairIndex, 0], DirectionPairs[directionPairIndex, 1]);
        }

        private void RestartCurrentDirection()
        {
            string primary = snapshot != null && snapshot.rallyConfiguration != null
                ? snapshot.rallyConfiguration.primaryRally
                : DirectionPairs[directionPairIndex, 0];
            string secondary = snapshot != null && snapshot.rallyConfiguration != null
                ? snapshot.rallyConfiguration.secondaryRally
                : DirectionPairs[directionPairIndex, 1];
            RestartWithPair(primary, secondary);
        }

        private void RestartWithPair(string primary, string secondary)
        {
            lastEventSequence = 0;
            evidence?.ResetRun();
            cameraController?.ReturnHome();
            var body = new G45RestartCommandDto { primaryRally = primary, secondaryRally = secondary };
            StartCoroutine(Post("/restart", JsonUtility.ToJson(body), "新的进攻已经准备好。"));
        }

        private IEnumerator LaunchSidecarAfterMapDefinition()
        {
#if !UNITY_WEBGL
            while (no328MapDefinition != null && no328MapDefinition.IsLoading)
                yield return null;
            if (no328MapDefinition == null || !no328MapDefinition.IsReady)
            {
                UnityEngine.Debug.LogError("[G45_BRIDGE_SIDECAR_NOT_STARTED] Canonical map layout is not ready: "
                    + (no328MapDefinition == null ? "loader missing" : no328MapDefinition.Error));
                yield break;
            }
            TryLaunchSidecar(no328MapDefinition.LayoutId);
#else
            yield break;
#endif
        }

        private void TryLaunchSidecar(string authoritativeLayoutId = null)
        {
#if !UNITY_WEBGL
            if (!autoLaunchWindowsSidecar) return;
            try
            {
                string projectOrBuildRoot = Application.isEditor
                    ? Path.GetFullPath(Path.Combine(Application.dataPath, "..", ".."))
                    : Path.GetDirectoryName(Application.dataPath);
                string sidecarPath = Application.isEditor
                    ? Path.Combine(projectOrBuildRoot, "dist-g45-bridge", "g45-gameplay-host.mjs")
                    : Path.Combine(projectOrBuildRoot ?? string.Empty, "GameplayBridge", "g45-gameplay-host.mjs");
                if (!File.Exists(sidecarPath))
                {
                    UnityEngine.Debug.LogWarning("G45 sidecar bundle not found: " + sidecarPath);
                    return;
                }
                var startInfo = new ProcessStartInfo
                {
                    FileName = "node.exe",
                    Arguments = "\"" + sidecarPath + "\"",
                    WorkingDirectory = Path.GetDirectoryName(sidecarPath),
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                string requestedLayoutId = !string.IsNullOrWhiteSpace(authoritativeLayoutId)
                    ? authoritativeLayoutId.Trim()
                    : !string.IsNullOrWhiteSpace(mapLayoutId) ? mapLayoutId.Trim() : string.Empty;
                if (!string.IsNullOrWhiteSpace(authoritativeLayoutId)
                    && !string.IsNullOrWhiteSpace(mapLayoutId)
                    && !string.Equals(authoritativeLayoutId.Trim(), mapLayoutId.Trim(), StringComparison.Ordinal))
                {
                    UnityEngine.Debug.LogWarning("Serialized mapLayoutId differs from canonical JSON; using JSON layoutId="
                        + authoritativeLayoutId.Trim());
                }
                if (!string.IsNullOrEmpty(requestedLayoutId))
                {
                    // Environment transport avoids command-line quoting ambiguity.
                    // Empty legacy scenes do not set this environment variable.
                    startInfo.EnvironmentVariables["G45_MAP_LAYOUT_ID"] = requestedLayoutId;
                }
                sidecarProcess = Process.Start(startInfo);
                if (sidecarProcess == null)
                {
                    UnityEngine.Debug.LogWarning("G45 gameplay sidecar did not return a process handle: " + sidecarPath);
                    return;
                }
                UnityEngine.Debug.Log("[G45_BRIDGE_SIDECAR_STARTED] pid=" + sidecarProcess.Id + " path=" + sidecarPath);
                StartCoroutine(VerifySidecarStayedAlive(sidecarProcess));
            }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogWarning("Unable to auto-start G45 gameplay sidecar: " + exception.Message);
            }
#endif
        }

#if !UNITY_WEBGL
        private static IEnumerator VerifySidecarStayedAlive(Process process)
        {
            yield return new WaitForSecondsRealtime(0.75f);
            try
            {
                if (process != null && process.HasExited)
                    UnityEngine.Debug.LogWarning("G45 gameplay sidecar exited during startup with code " + process.ExitCode + ".");
            }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogWarning("Unable to verify G45 sidecar process: " + exception.Message);
            }
        }
#endif
    }
}
