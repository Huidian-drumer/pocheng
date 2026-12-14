using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using UnityEngine;

namespace StrategyDefense.NO328OriginalRestore
{
    [Serializable]
    public sealed class NO328RoadPoint
    {
        public float x;
        public float y;
    }

    [Serializable]
    public sealed class NO328RoadSourceBinding
    {
        public string scenePath;
        public string hierarchyPath;
        public string measurement;
        public string note;
    }

    [Serializable]
    public sealed class NO328WorldPoint
    {
        public float x;
        public float y;
        public float z;
    }

    [Serializable]
    public sealed class NO328RoadCoordinateMapping
    {
        public NO328RoadPoint gameplayOrigin;
        public NO328WorldPoint worldOrigin;
        public NO328WorldPoint gameXWorldAxis;
        public NO328WorldPoint gameYWorldAxis;
        public float worldUnitsPerGameplayUnit;
        public string north;
    }

    [Serializable]
    public sealed class NO328RoadNavigationPolicy
    {
        public float sampleSpacing;
        public float groundClearance;
        public float requiredNodeTolerance;
        public string shortcutPolicy;
        public string offCorridorPolicy;
        public string bridgeCrossingPolicy;
        public string postCombatPolicy;
    }

    [Serializable]
    public sealed class NO328RoadNode
    {
        public string id;
        public string routeId;
        public NO328RoadPoint point;
        public string kind;
        public NO328RoadSourceBinding source;
    }

    [Serializable]
    public sealed class NO328RoadEndpoint
    {
        public string id;
        public string kind;
        public NO328RoadPoint point;
        public NO328RoadPoint[] accessPolygon = Array.Empty<NO328RoadPoint>();
        public string relatedStructureId;
        public bool mustBeOutsideRelatedFootprint;
        public string sourceHierarchyPath;
        public string sourceObjectName;
    }

    [Serializable]
    public sealed class NO328RoadFootprint
    {
        public string id;
        public string kind;
        public NO328RoadPoint[] polygon = Array.Empty<NO328RoadPoint>();
        public string sourceHierarchyPath;
        public string sourceObjectName;
    }

    [Serializable]
    public sealed class NO328RoadRoute
    {
        public string id;
        public string label;
        public string status;
        public string tacticalRole;
        public string startEndpointId;
        public string goalEndpointId;
        public string[] orderedSegmentIds = Array.Empty<string>();
        public string[] requiredNodeIds = Array.Empty<string>();
    }

    [Serializable]
    public sealed class NO328RoadSegment
    {
        public string id;
        public string routeId;
        public string fromNodeId;
        public string toNodeId;
        public string kind;
        public NO328RoadPoint[] centerlinePoints = Array.Empty<NO328RoadPoint>();
        public float halfWidth;
        public NO328RoadPoint[] corridorPolygon = Array.Empty<NO328RoadPoint>();
        public NO328RoadPoint[] deckPolygon = Array.Empty<NO328RoadPoint>();
        public string sourceHierarchyPath;
        public string sourceObjectName;
    }

    [Serializable]
    public sealed class NO328RoadCorridorContract
    {
        public int schemaVersion;
        public string contractId;
        public string contractVersion;
        public string contractHash;
        public string sourceScenePath;
        public string sourceSceneHash;
        public string protectedScenePath;
        public string protectedSceneHash;
        public string canonicalMapPath;
        public string canonicalMapHash;
        public NO328RoadCoordinateMapping coordinateMapping;
        public NO328RoadNavigationPolicy navigationPolicy;
        public NO328RoadFootprint[] structureFootprints = Array.Empty<NO328RoadFootprint>();
        public NO328RoadEndpoint[] endpoints = Array.Empty<NO328RoadEndpoint>();
        public NO328RoadNode[] nodes = Array.Empty<NO328RoadNode>();
        public NO328RoadRoute[] routes = Array.Empty<NO328RoadRoute>();
        public NO328RoadSegment[] segments = Array.Empty<NO328RoadSegment>();
    }

    [Serializable]
    internal sealed class NO328RoadCorridorRuntimeRecord
    {
        public string task = "NO328_ORIGINAL_ENVIRONMENT_RESTORE_AND_GAMEPLAY_BINDING";
        public string scope = "ROAD_CORRIDOR_CALIBRATION_ONLY";
        public string generatedAtUtc;
        public string engineVersion;
        public string activeScene;
        public string contractId;
        public string contractVersion;
        public string declaredContractHash;
        public string contractFileSha256;
        public string sourceSceneHash;
        public string protectedSceneHash;
        public string canonicalMapHash;
        public string resolution;
        public string[] screenshots;
        public string[] screenshotSha256;
        public string gameplayConnectionState = "NOT_CONNECTED_ROUTE_REVIEW_ONLY";
        public bool permanentRouteGeometryCreated;
        public string result;
        public string notes;
    }

    /// <summary>
    /// Review-only Windows capture.  All centerlines, corridor polygons and
    /// bridge decks come from the same JSON contract consumed by TypeScript.
    /// It adds no scene geometry and never starts the gameplay bridge.
    /// </summary>
    public sealed class NO328RoadCorridorReviewCapture : MonoBehaviour
    {
        private const string ContractRelativePath =
            "config/maps/NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json";

        public Camera reviewCamera;
        public Font chineseFont;
        public TextAsset routeContractAsset;
        [TextArea(3, 12)] public string routeContractJson;

        private NO328RoadCorridorContract contract;
        private string contractFileSha256 = string.Empty;
        private GUIStyle labelStyle;
        private GUIStyle titleStyle;
        private GUIStyle smallStyle;
        private Vector3 initialCameraPosition;
        private Quaternion initialCameraRotation;
        private Vector3 initialFocus;
        private float initialOrthographicSize;
        private string viewCaption = "黄线校准后：同镜头道路走廊";
        private bool drawAllRoutes = true;
        private string routeFilter = string.Empty;
        private string captureFailure = string.Empty;

        private IEnumerator Start()
        {
            Application.runInBackground = true;
            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = 60;
            try
            {
                if (reviewCamera == null || !reviewCamera.enabled || !reviewCamera.gameObject.activeInHierarchy)
                    reviewCamera = Camera.main;
                if (reviewCamera == null || !reviewCamera.enabled || !reviewCamera.gameObject.activeInHierarchy)
                    throw new InvalidOperationException("Enabled review camera is missing.");

                LoadContract();
                initialCameraPosition = reviewCamera.transform.position;
                initialCameraRotation = reviewCamera.transform.rotation;
                initialOrthographicSize = reviewCamera.orthographicSize;
                initialFocus = FocusOnGround(reviewCamera);
            }
            catch (Exception exception)
            {
                FailAndQuit("INITIALIZE", exception);
                yield break;
            }

            for (int index = 0; index < 60; index++) yield return new WaitForEndOfFrame();

            RestoreOverview();
            viewCaption = "黄线校准后：同镜头道路走廊";
            drawAllRoutes = true;
            routeFilter = string.Empty;
            yield return Capture("02_AFTER_YELLOW_CALIBRATED.png");
            if (AbortAfterCaptureFailure()) yield break;

            yield return CaptureCloseup(
                "03_BASE_EXIT_ROAD_JOIN.png",
                "基地出口 → 原道路接入段",
                EndpointPoint("ATTACKER_EXIT"), 20f, "YELLOW");
            if (AbortAfterCaptureFailure()) yield break;
            yield return CaptureCloseup(
                "04_YELLOW_JUNCTION.png",
                "黄线：真实路口与转折",
                NodePoint("YELLOW", "ROAD_JUNCTION"), 23f, "YELLOW");
            if (AbortAfterCaptureFailure()) yield break;
            yield return CaptureCloseup(
                "05_YELLOW_BRIDGE_HEAD_AND_DECK.png",
                "黄线：桥头 → 桥面 → 桥尾",
                SegmentMidpoint("YELLOW", "BRIDGE"), 18f, "YELLOW");
            if (AbortAfterCaptureFailure()) yield break;
            yield return CaptureCloseup(
                "06_CORE_APPROACH.png",
                "核心前院：合法接近区（非建筑中心）",
                EndpointPoint("CORE_APPROACH"), 21f, "YELLOW");
            if (AbortAfterCaptureFailure()) yield break;
            yield return CaptureCloseup(
                "07_BLUE_ROUTE_CHECK.png",
                "蓝线同规则复核：道路、桥面、端点",
                SegmentMidpoint("BLUE", "BRIDGE"), 21f, "BLUE");
            if (AbortAfterCaptureFailure()) yield break;

            RestoreOverview();
            WriteRuntimeRecord();
            yield return new WaitForSecondsRealtime(0.35f);
            Application.Quit(0);
        }

        private void LoadContract()
        {
            string json;
            if (!string.IsNullOrWhiteSpace(routeContractJson))
            {
                json = routeContractJson;
                contractFileSha256 = Sha256(Encoding.UTF8.GetBytes(json));
            }
            else if (routeContractAsset != null)
            {
                json = routeContractAsset.text;
                contractFileSha256 = Sha256(routeContractAsset.bytes);
            }
            else
            {
                string path = Path.Combine(Application.streamingAssetsPath, ContractRelativePath);
                if (!File.Exists(path)) throw new FileNotFoundException("Road corridor contract missing.", path);
                json = File.ReadAllText(path, Encoding.UTF8);
                contractFileSha256 = Sha256(path);
            }
            contract = JsonUtility.FromJson<NO328RoadCorridorContract>(json);
            if (contract == null || contract.schemaVersion != 1)
                throw new InvalidDataException("Unsupported or empty road corridor contract.");
        }

        private IEnumerator CaptureCloseup(
            string fileName, string caption, NO328RoadPoint point, float orthographicSize, string filter)
        {
            if (point == null)
            {
                captureFailure = "Required close-up anchor is missing: " + caption;
                yield break;
            }
            FocusCamera(GameToWorld(point, 0f), orthographicSize);
            viewCaption = caption;
            drawAllRoutes = string.IsNullOrEmpty(filter);
            routeFilter = filter ?? string.Empty;
            for (int index = 0; index < 12; index++) yield return new WaitForEndOfFrame();
            yield return Capture(fileName);
        }

        private IEnumerator Capture(string fileName)
        {
            string directory = EvidenceDirectory();
            Directory.CreateDirectory(directory);
            string path = Path.Combine(directory, fileName);
            if (File.Exists(path)) File.Delete(path);
            yield return new WaitForEndOfFrame();
            ScreenCapture.CaptureScreenshot(path);
            float deadline = Time.realtimeSinceStartup + 20f;
            while ((!File.Exists(path) || new FileInfo(path).Length == 0L)
                   && Time.realtimeSinceStartup < deadline)
                yield return null;
            if (!File.Exists(path) || new FileInfo(path).Length == 0L)
            {
                captureFailure = "Screenshot timed out or was empty: " + path;
                Debug.LogError("[NO328_ROAD_CORRIDOR_CAPTURE_FAILED] " + path);
            }
            else
                Debug.Log("[NO328_ROAD_CORRIDOR_CAPTURE_READY] " + path);
        }

        private bool AbortAfterCaptureFailure()
        {
            if (string.IsNullOrEmpty(captureFailure)) return false;
            FailAndQuit("CAPTURE", new IOException(captureFailure));
            return true;
        }

        private void FailAndQuit(string stage, Exception exception)
        {
            string directory = EvidenceDirectory();
            try
            {
                Directory.CreateDirectory(directory);
                File.WriteAllText(
                    Path.Combine(directory, "NO328_ROAD_CORRIDOR_RUNTIME_FAILURE.txt"),
                    stage + Environment.NewLine + exception + Environment.NewLine,
                    new UTF8Encoding(false));
            }
            catch (Exception recordException)
            {
                Debug.LogException(recordException);
            }
            Debug.LogException(exception);
            Application.Quit(2);
        }

        private void OnGUI()
        {
            if (contract == null || reviewCamera == null) return;
            EnsureStyles();

            IEnumerable<NO328RoadRoute> routes = contract.routes ?? Array.Empty<NO328RoadRoute>();
            foreach (NO328RoadRoute route in routes)
            {
                if (!drawAllRoutes && !string.Equals(route.id, routeFilter, StringComparison.OrdinalIgnoreCase))
                    continue;
                Color color = string.Equals(route.id, "YELLOW", StringComparison.OrdinalIgnoreCase)
                    ? new Color(1f, 0.72f, 0.10f, 0.98f)
                    : new Color(0.10f, 0.78f, 1f, 0.98f);
                DrawRoute(route, color);
            }

            foreach (NO328RoadFootprint footprint in contract.structureFootprints ?? Array.Empty<NO328RoadFootprint>())
                DrawPolygon(footprint.polygon, new Color(1f, 0.28f, 0.30f, 0.95f), 2f);
            foreach (NO328RoadEndpoint endpoint in contract.endpoints ?? Array.Empty<NO328RoadEndpoint>())
            {
                DrawPolygon(endpoint.accessPolygon, new Color(0.42f, 1f, 0.56f, 0.92f), 2f);
                DrawPointLabel(endpoint.point, EndpointLabel(endpoint.id), new Color(0.42f, 1f, 0.56f, 1f));
            }

            // Draw the caption last so route annotations can never obscure the evidence title.
            DrawPanel(new Rect(18f, 16f, 790f, 68f), new Color(0.02f, 0.08f, 0.12f, 0.86f));
            GUI.Label(new Rect(32f, 22f, 760f, 30f), viewCaption, titleStyle);
            GUI.Label(new Rect(32f, 52f, 760f, 24f),
                "审阅模式：标注与 Simulation 校验共用同一路线合同；正常场景无永久粗线",
                labelStyle);
        }

        private void DrawRoute(NO328RoadRoute route, Color color)
        {
            var segmentsById = (contract.segments ?? Array.Empty<NO328RoadSegment>())
                .Where(segment => string.Equals(segment.routeId, route.id, StringComparison.OrdinalIgnoreCase))
                .ToDictionary(segment => segment.id, segment => segment, StringComparer.Ordinal);
            string[] orderedIds = route.orderedSegmentIds ?? Array.Empty<string>();
            for (int segmentIndex = 0; segmentIndex < orderedIds.Length; segmentIndex++)
            {
                string segmentId = orderedIds[segmentIndex];
                if (!segmentsById.TryGetValue(segmentId, out NO328RoadSegment segment)) continue;
                DrawPolyline(segment.centerlinePoints, color, 4f);
                DrawPolygon(segment.corridorPolygon, new Color(color.r, color.g, color.b, 0.82f), 1.4f);
                if (string.Equals(segment.kind, "BRIDGE", StringComparison.OrdinalIgnoreCase))
                    DrawPolygon(segment.deckPolygon, Color.white, 2.4f);

                NO328RoadPoint middle = PolylineMidpoint(segment.centerlinePoints);
                string previousKind = segmentIndex > 0
                                      && segmentsById.TryGetValue(orderedIds[segmentIndex - 1], out NO328RoadSegment previous)
                    ? previous.kind
                    : string.Empty;
                bool startsImportantGroup = (string.Equals(segment.kind, "BRIDGE", StringComparison.OrdinalIgnoreCase)
                                             || string.Equals(segment.kind, "ROAD_JUNCTION", StringComparison.OrdinalIgnoreCase))
                                            && !string.Equals(segment.kind, previousKind, StringComparison.OrdinalIgnoreCase);
                bool important = segmentIndex == 0 || segmentIndex == orderedIds.Length - 1 || startsImportantGroup;
                if (middle != null && important)
                    DrawPointLabel(middle, SegmentLabel(segment), color);
            }
        }

        private void DrawPolyline(IReadOnlyList<NO328RoadPoint> points, Color color, float width)
        {
            if (points == null || points.Count < 2) return;
            for (int index = 0; index < points.Count - 1; index++)
                DrawLine(ToGui(GameToWorld(points[index], 1.2f)), ToGui(GameToWorld(points[index + 1], 1.2f)), color, width);
        }

        private void DrawPolygon(IReadOnlyList<NO328RoadPoint> points, Color color, float width)
        {
            if (points == null || points.Count < 3) return;
            for (int index = 0; index < points.Count; index++)
            {
                int next = (index + 1) % points.Count;
                DrawLine(ToGui(GameToWorld(points[index], 1.05f)), ToGui(GameToWorld(points[next], 1.05f)), color, width);
            }
        }

        private void DrawPointLabel(NO328RoadPoint point, string text, Color color)
        {
            if (point == null) return;
            Vector2 screen = ToGui(GameToWorld(point, 1.4f));
            if (screen.x < 0f || screen.y < 88f || screen.x > Screen.width || screen.y > Screen.height)
                return;
            DrawPanel(new Rect(screen.x - 4f, screen.y - 4f, 8f, 8f), color);
            Vector2 size = smallStyle.CalcSize(new GUIContent(text));
            Rect box = new Rect(screen.x + 7f, screen.y - size.y * 0.5f - 3f, size.x + 10f, size.y + 6f);
            DrawPanel(box, new Color(0.02f, 0.05f, 0.07f, 0.82f));
            GUI.Label(new Rect(box.x + 5f, box.y + 3f, size.x, size.y), text, smallStyle);
        }

        private NO328RoadPoint EndpointPoint(string id)
        {
            return (contract.endpoints ?? Array.Empty<NO328RoadEndpoint>())
                .FirstOrDefault(value => string.Equals(value.id, id, StringComparison.OrdinalIgnoreCase))?.point;
        }

        private NO328RoadPoint NodePoint(string routeId, string kind)
        {
            return (contract.nodes ?? Array.Empty<NO328RoadNode>())
                .FirstOrDefault(value => string.Equals(value.routeId, routeId, StringComparison.OrdinalIgnoreCase)
                                         && string.Equals(value.kind, kind, StringComparison.OrdinalIgnoreCase))?.point;
        }

        private NO328RoadPoint SegmentMidpoint(string routeId, string kind)
        {
            NO328RoadSegment segment = (contract.segments ?? Array.Empty<NO328RoadSegment>())
                .FirstOrDefault(value => string.Equals(value.routeId, routeId, StringComparison.OrdinalIgnoreCase)
                                         && string.Equals(value.kind, kind, StringComparison.OrdinalIgnoreCase));
            return segment == null ? null : PolylineMidpoint(segment.centerlinePoints);
        }

        private static NO328RoadPoint PolylineMidpoint(IReadOnlyList<NO328RoadPoint> points)
        {
            if (points == null || points.Count == 0) return null;
            return points[points.Count / 2];
        }

        private static string SegmentLabel(NO328RoadSegment segment)
        {
            string kind = string.Equals(segment.kind, "BRIDGE", StringComparison.OrdinalIgnoreCase)
                ? "桥面"
                : "道路";
            return string.Format(CultureInfo.InvariantCulture, "{0}  {1}  中心可用半宽≈{2:0.#}",
                segment.id, kind, segment.halfWidth);
        }

        private static string EndpointLabel(string id)
        {
            if (string.Equals(id, "ATTACKER_EXIT", StringComparison.OrdinalIgnoreCase)) return "基地外合法出口";
            if (string.Equals(id, "CORE_APPROACH", StringComparison.OrdinalIgnoreCase)) return "核心合法接近区";
            return id;
        }

        private Vector3 GameToWorld(NO328RoadPoint point, float lift)
        {
            NO328RoadCoordinateMapping mapping = contract.coordinateMapping;
            if (mapping == null || mapping.worldOrigin == null
                                || mapping.gameXWorldAxis == null || mapping.gameYWorldAxis == null)
                throw new InvalidDataException("Coordinate mapping is missing from the road contract.");
            float gameX = point.x - (mapping.gameplayOrigin?.x ?? 0f);
            float gameY = point.y - (mapping.gameplayOrigin?.y ?? 0f);
            Vector3 worldOrigin = new Vector3(mapping.worldOrigin.x, mapping.worldOrigin.y, mapping.worldOrigin.z);
            Vector3 axisX = new Vector3(mapping.gameXWorldAxis.x, mapping.gameXWorldAxis.y, mapping.gameXWorldAxis.z);
            Vector3 axisY = new Vector3(mapping.gameYWorldAxis.x, mapping.gameYWorldAxis.y, mapping.gameYWorldAxis.z);
            Vector3 mapped = worldOrigin
                             + axisX * (gameX * mapping.worldUnitsPerGameplayUnit)
                             + axisY * (gameY * mapping.worldUnitsPerGameplayUnit);
            Vector3 origin = new Vector3(mapped.x, 35f, mapped.z);
            if (Physics.Raycast(origin, Vector3.down, out RaycastHit hit, 70f, ~0, QueryTriggerInteraction.Ignore))
                return hit.point + Vector3.up * lift;
            return new Vector3(mapped.x, mapped.y + lift, mapped.z);
        }

        private void FocusCamera(Vector3 focus, float orthographicSize)
        {
            Vector3 offset = initialCameraPosition - initialFocus;
            reviewCamera.transform.SetPositionAndRotation(focus + offset, initialCameraRotation);
            reviewCamera.orthographicSize = orthographicSize;
        }

        private void RestoreOverview()
        {
            reviewCamera.transform.SetPositionAndRotation(initialCameraPosition, initialCameraRotation);
            reviewCamera.orthographicSize = initialOrthographicSize;
        }

        private static Vector3 FocusOnGround(Camera camera)
        {
            Ray ray = new Ray(camera.transform.position, camera.transform.forward);
            Plane plane = new Plane(Vector3.up, Vector3.zero);
            return plane.Raycast(ray, out float distance) ? ray.GetPoint(distance) : Vector3.zero;
        }

        private Vector2 ToGui(Vector3 world)
        {
            Vector3 screen = reviewCamera.WorldToScreenPoint(world);
            return new Vector2(screen.x, Screen.height - screen.y);
        }

        private void EnsureStyles()
        {
            if (labelStyle != null) return;
            labelStyle = new GUIStyle(GUI.skin.label)
            {
                font = chineseFont,
                fontSize = 17,
                fontStyle = FontStyle.Bold,
                alignment = TextAnchor.MiddleLeft
            };
            labelStyle.normal.textColor = Color.white;
            titleStyle = new GUIStyle(labelStyle) { fontSize = 23 };
            smallStyle = new GUIStyle(labelStyle) { fontSize = 14 };
        }

        private static void DrawPanel(Rect rect, Color color)
        {
            Color previous = GUI.color;
            GUI.color = color;
            GUI.DrawTexture(rect, Texture2D.whiteTexture);
            GUI.color = previous;
        }

        private static void DrawLine(Vector2 from, Vector2 to, Color color, float width)
        {
            Matrix4x4 previousMatrix = GUI.matrix;
            Color previousColor = GUI.color;
            Vector2 delta = to - from;
            float angle = Mathf.Atan2(delta.y, delta.x) * Mathf.Rad2Deg;
            GUI.color = color;
            GUIUtility.RotateAroundPivot(angle, from);
            GUI.DrawTexture(new Rect(from.x, from.y - width * 0.5f, delta.magnitude, width), Texture2D.whiteTexture);
            GUI.matrix = previousMatrix;
            GUI.color = previousColor;
        }

        private void WriteRuntimeRecord()
        {
            string directory = EvidenceDirectory();
            string[] names =
            {
                "02_AFTER_YELLOW_CALIBRATED.png",
                "03_BASE_EXIT_ROAD_JOIN.png",
                "04_YELLOW_JUNCTION.png",
                "05_YELLOW_BRIDGE_HEAD_AND_DECK.png",
                "06_CORE_APPROACH.png",
                "07_BLUE_ROUTE_CHECK.png"
            };
            string[] hashes = names.Select(name =>
            {
                string path = Path.Combine(directory, name);
                return File.Exists(path) && new FileInfo(path).Length > 0L ? Sha256(path) : "MISSING";
            }).ToArray();
            var record = new NO328RoadCorridorRuntimeRecord
            {
                generatedAtUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                engineVersion = Application.unityVersion,
                activeScene = UnityEngine.SceneManagement.SceneManager.GetActiveScene().path,
                contractId = contract.contractId,
                contractVersion = contract.contractVersion,
                declaredContractHash = contract.contractHash,
                contractFileSha256 = contractFileSha256,
                sourceSceneHash = contract.sourceSceneHash,
                protectedSceneHash = contract.protectedSceneHash,
                canonicalMapHash = contract.canonicalMapHash,
                resolution = Screen.width + "x" + Screen.height,
                screenshots = names,
                screenshotSha256 = hashes,
                permanentRouteGeometryCreated = false,
                result = hashes.All(hash => hash != "MISSING") ? "CAPTURE_COMPLETE" : "CAPTURE_INCOMPLETE",
                notes = "Real Windows Player frames. Route overlays are review-only OnGUI projection from the shared JSON; no floor, road, obstacle or environment object was added or moved."
            };
            File.WriteAllText(
                Path.Combine(directory, "NO328_ROAD_CORRIDOR_RUNTIME.json"),
                JsonUtility.ToJson(record, true) + "\n",
                new UTF8Encoding(false));
        }

        private static string EvidenceDirectory()
        {
            string[] args = Environment.GetCommandLineArgs();
            for (int index = 0; index < args.Length - 1; index++)
                if (string.Equals(args[index], "-roadCorridorEvidenceDir", StringComparison.OrdinalIgnoreCase))
                    return Path.GetFullPath(args[index + 1]);
            return Path.Combine(Directory.GetParent(Application.dataPath)?.FullName ?? Application.dataPath, "Evidence");
        }

        private static string Sha256(string path)
        {
            using (SHA256 algorithm = SHA256.Create())
            using (FileStream stream = File.OpenRead(path))
                return string.Concat(algorithm.ComputeHash(stream).Select(value => value.ToString("x2")));
        }

        private static string Sha256(byte[] bytes)
        {
            using (SHA256 algorithm = SHA256.Create())
                return string.Concat(algorithm.ComputeHash(bytes).Select(value => value.ToString("x2")));
        }
    }
}
