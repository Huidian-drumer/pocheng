using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using StrategyDefense.NO328;
using StrategyDefense.SideAssault;
using UnityEngine;

namespace StrategyDefense.NO328OriginalRoadLiveMarch
{
    /// <summary>
    /// Optional review overlay plus Player-side evidence.  It reads the exact
    /// embedded road contract and the already-presented unit instances.  It never
    /// writes Gameplay state and creates no saved scene geometry.
    /// </summary>
    public sealed class NO328OriginalRoadLiveMarchDiagnostics : MonoBehaviour
    {
        [Serializable] private sealed class PointDto { public float x; public float y; }
        [Serializable] private sealed class WorldPointDto { public float x; public float y; public float z; }
        [Serializable] private sealed class MappingDto
        {
            public WorldPointDto worldOrigin;
            public float worldUnitsPerGameplayUnit;
        }
        [Serializable] private sealed class NodeDto
        {
            public string id;
            public string routeId;
            public PointDto point;
            public string kind;
        }
        [Serializable] private sealed class RouteDto
        {
            public string id;
            public string[] requiredNodeIds = Array.Empty<string>();
        }
        [Serializable] private sealed class SegmentDto
        {
            public string id;
            public string routeId;
            public string kind;
            public PointDto[] deckPolygon = Array.Empty<PointDto>();
        }
        [Serializable] private sealed class ContractDto
        {
            public string contractId;
            public string contractVersion;
            public string contractHash;
            public MappingDto coordinateMapping;
            public NodeDto[] nodes = Array.Empty<NodeDto>();
            public RouteDto[] routes = Array.Empty<RouteDto>();
            public SegmentDto[] segments = Array.Empty<SegmentDto>();
        }
        [Serializable] private sealed class TracePointRecord
        {
            public long tick;
            public float x;
            public float y;
        }
        [Serializable] private sealed class SquadTraceRecord
        {
            public string squadId;
            public string publicRouteId;
            public string contractRouteId;
            public List<TracePointRecord> trace = new List<TracePointRecord>();
        }
        [Serializable] private sealed class BridgeMemberRecord
        {
            public string unitId;
            public string squadId;
            public string publicRouteId;
            public string contractRouteId;
            public string segmentId;
            public int expectedSamples;
            public int presentedSamples;
            public int missingPresentationSamples;
            public bool lastPresentationVisible;
            public int samples;
            public int rootOutsideDeckSamples;
            public int rendererBoundsOutsideDeckSamples;
            public float latestAuthoritativeX;
            public float latestAuthoritativeY;
            public float latestPresentedX;
            public float latestPresentedY;
        }
        [Serializable] private sealed class BridgeSquadMemberRecord
        {
            public string squadId;
            public string publicRouteId;
            public string contractRouteId;
            public List<string> segmentIds = new List<string>();
            public List<string> expectedMemberIds = new List<string>();
            public int expectedMemberCount;
            public List<string> presentedDistinctIds = new List<string>();
            public int presentedDistinctCount;
            public List<string> missingDistinctIds = new List<string>();
            public int missingDistinctCount;
        }
        [Serializable] private sealed class TaskRecord
        {
            public string squadId;
            public string role;
            public string publicRouteId;
            public string contractRouteId;
            public string status;
            public int waypointIndex;
            public int waypointCount;
            public string currentSegmentId;
            public string currentSegmentKind;
            public string waitReason;
            public string arrivalSlotId;
            public bool reachedGoal;
            public float x;
            public float y;
        }
        [Serializable] private sealed class DiagnosticsDocument
        {
            public string schemaVersion = "2.0.0";
            public string writtenAt;
            public string reason;
            public string evidenceKind = "WINDOWS_PLAYER_PRESENTATION_READ_ONLY";
            public string evidenceCaseId;
            public string contractId;
            public string contractVersion;
            public string contractHash;
            public string matchId;
            public long tick;
            public bool debugOverlayEnabled;
            public bool gameplayStateMutatedByDiagnostics;
            public List<SquadTraceRecord> squadTraces = new List<SquadTraceRecord>();
            public List<BridgeMemberRecord> bridgeMembers = new List<BridgeMemberRecord>();
            public List<BridgeSquadMemberRecord> bridgeSquadMembers = new List<BridgeSquadMemberRecord>();
            public List<TaskRecord> tasks = new List<TaskRecord>();
            public string notes;
        }

        public TextAsset routeContractAsset;
        [TextArea(4, 12)] public string routeContractJson;
        public NO328GroundSurfaceRaycaster groundSurface;
        public SideAssaultPresentationController presentation;
        public bool debugOverlayEnabledAtStartup;
        [Min(0.03f)] public float contractLineWidth = 0.1f;
        [Min(0.02f)] public float traceLineWidth = 0.065f;

        private ContractDto contract;
        private SideAssaultGameplaySnapshotDto latestSnapshot;
        private readonly Dictionary<string, SquadTraceRecord> traces =
            new Dictionary<string, SquadTraceRecord>(StringComparer.Ordinal);
        private readonly Dictionary<string, BridgeMemberRecord> bridgeMembers =
            new Dictionary<string, BridgeMemberRecord>(StringComparer.Ordinal);
        private readonly Dictionary<string, BridgeSquadMemberRecord> bridgeSquadMembers =
            new Dictionary<string, BridgeSquadMemberRecord>(StringComparer.Ordinal);
        private readonly Dictionary<string, LineRenderer> traceLines =
            new Dictionary<string, LineRenderer>(StringComparer.Ordinal);
        private GameObject overlayRoot;
        private Material overlayMaterial;
        private bool overlayVisible;
        private float nextWriteAt;

        public bool OverlayVisible => overlayVisible;
        public string ContractId => contract != null ? contract.contractId : string.Empty;
        public string ContractVersion => contract != null ? contract.contractVersion : string.Empty;
        public string ContractHash => contract != null ? contract.contractHash : string.Empty;

        private void Awake()
        {
            if (groundSurface == null) groundSurface = GetComponent<NO328GroundSurfaceRaycaster>();
            if (presentation == null) presentation = GetComponent<SideAssaultPresentationController>();
            string contractText = routeContractAsset != null
                ? routeContractAsset.text
                : routeContractJson;
            if (string.IsNullOrWhiteSpace(contractText))
            {
                Debug.LogError("[NO328_LIVE_MARCH_CONTRACT_MISSING] Embedded route contract is unavailable.");
                enabled = false;
                return;
            }
            try
            {
                contract = JsonUtility.FromJson<ContractDto>(contractText);
                if (contract == null || string.IsNullOrWhiteSpace(contract.contractId)
                    || contract.nodes == null || contract.nodes.Length == 0)
                    throw new InvalidDataException("Embedded route contract has no usable nodes.");
            }
            catch (Exception exception)
            {
                Debug.LogError("[NO328_LIVE_MARCH_CONTRACT_REJECTED] " + exception);
                enabled = false;
                return;
            }

            bool commandLineDebug = Environment.GetCommandLineArgs().Any(value =>
                string.Equals(value, "-roadLiveMarchDebug", StringComparison.OrdinalIgnoreCase));
            SetOverlayVisible(debugOverlayEnabledAtStartup || commandLineDebug);
        }

        private void Update()
        {
            if (Input.GetKeyDown(KeyCode.F9)) SetOverlayVisible(!overlayVisible);
            if (latestSnapshot != null && Time.unscaledTime >= nextWriteAt)
            {
                nextWriteAt = Time.unscaledTime + 2f;
                WriteDiagnostics("PERIODIC");
            }
        }

        private void LateUpdate()
        {
            if (latestSnapshot == null || contract == null) return;
            SamplePresentedBridgeMembers();
            if (overlayVisible) RefreshTraceLines();
        }

        private void OnApplicationQuit()
        {
            if (latestSnapshot != null) WriteDiagnostics("PLAYER_EXIT");
        }

        private void OnDestroy()
        {
            if (overlayMaterial != null) Destroy(overlayMaterial);
        }

        public void ApplySnapshot(SideAssaultGameplaySnapshotDto snapshot)
        {
            if (snapshot == null || contract == null) return;
            if (latestSnapshot != null
                && !string.Equals(latestSnapshot.matchId, snapshot.matchId, StringComparison.Ordinal))
                ResetMatchDiagnostics();
            latestSnapshot = snapshot;
            Dictionary<string, SideAssaultTaskDto> taskBySquad = BuildTaskLookup(snapshot.tasks);
            foreach (SideAssaultLegacyUnitDto unit in snapshot.units ?? Array.Empty<SideAssaultLegacyUnitDto>())
            {
                if (unit == null || unit.position2D == null || string.IsNullOrWhiteSpace(unit.squadId)) continue;
                if (!traces.TryGetValue(unit.squadId, out SquadTraceRecord trace))
                {
                    taskBySquad.TryGetValue(unit.squadId, out SideAssaultTaskDto task);
                    trace = new SquadTraceRecord
                    {
                        squadId = unit.squadId,
                        publicRouteId = task != null ? task.routeId : unit.routeId,
                        contractRouteId = task != null ? task.contractRouteId : unit.contractRouteId
                    };
                    traces.Add(unit.squadId, trace);
                }
                TracePointRecord previous = trace.trace.Count > 0 ? trace.trace[trace.trace.Count - 1] : null;
                if (previous != null && Distance(previous.x, previous.y, unit.position2D.x, unit.position2D.y) < 0.4f)
                    continue;
                trace.trace.Add(new TracePointRecord
                {
                    tick = snapshot.tick,
                    x = unit.position2D.x,
                    y = unit.position2D.y
                });
            }
        }

        private void ResetMatchDiagnostics()
        {
            traces.Clear();
            bridgeMembers.Clear();
            bridgeSquadMembers.Clear();
            foreach (LineRenderer line in traceLines.Values)
                if (line != null) Destroy(line.gameObject);
            traceLines.Clear();
            nextWriteAt = 0f;
        }

        public void SetOverlayVisible(bool visible)
        {
            overlayVisible = visible;
            if (visible && overlayRoot == null) BuildOverlay();
            if (overlayRoot != null) overlayRoot.SetActive(visible);
        }

        public void WriteDiagnostics(string reason)
        {
            if (contract == null || latestSnapshot == null) return;
            try
            {
                string directory = ResolveEvidenceDirectory();
                Directory.CreateDirectory(directory);
                var document = new DiagnosticsDocument
                {
                    writtenAt = DateTime.Now.ToString("O", CultureInfo.InvariantCulture),
                    reason = reason ?? string.Empty,
                    evidenceCaseId = ResolveEvidenceCaseId(latestSnapshot),
                    contractId = contract.contractId,
                    contractVersion = contract.contractVersion,
                    contractHash = contract.contractHash,
                    matchId = latestSnapshot.matchId,
                    tick = latestSnapshot.tick,
                    debugOverlayEnabled = overlayVisible,
                    gameplayStateMutatedByDiagnostics = false,
                    squadTraces = traces.Values.OrderBy(value => value.squadId, StringComparer.Ordinal).ToList(),
                    bridgeMembers = bridgeMembers.Values
                        .OrderBy(value => value.squadId, StringComparer.Ordinal)
                        .ThenBy(value => value.unitId, StringComparer.Ordinal)
                        .ThenBy(value => value.segmentId, StringComparer.Ordinal)
                        .ToList(),
                    bridgeSquadMembers = BuildBridgeSquadMemberRecords(),
                    tasks = BuildTaskRecords(latestSnapshot),
                    notes = "Presentation positions are sampled from the real instantiated unit roots. "
                        + "Renderer bounds are checked against the physical bridge deck polygon. "
                        + "bridgeSquadMembers compares every authoritative snapshot member id with distinct presented ids. "
                        + "This document does not mutate Simulation and is not full-match evidence."
                };
                File.WriteAllText(
                    Path.Combine(directory, "NO328_ORIGINAL_ROAD_LIVE_MARCH_VISUAL_DIAGNOSTICS.json"),
                    JsonUtility.ToJson(document, true) + "\n");
            }
            catch (Exception exception)
            {
                Debug.LogWarning("[NO328_LIVE_MARCH_DIAGNOSTICS_WRITE_FAILED] " + exception.Message);
            }
        }

        private void SamplePresentedBridgeMembers()
        {
            if (presentation == null || presentation.unitRoot == null) return;
            Dictionary<string, SideAssaultTaskDto> taskBySquad = BuildTaskLookup(latestSnapshot.tasks);
            Dictionary<string, SegmentDto> segmentById = BuildSegmentLookup(contract.segments);

            foreach (SideAssaultLegacyUnitDto unit in latestSnapshot.units ?? Array.Empty<SideAssaultLegacyUnitDto>())
            {
                if (unit == null || string.IsNullOrWhiteSpace(unit.unitId)
                    || string.IsNullOrWhiteSpace(unit.squadId) || unit.position2D == null) continue;
                if (!taskBySquad.TryGetValue(unit.squadId, out SideAssaultTaskDto task)) continue;
                string segmentId = !string.IsNullOrWhiteSpace(task.currentSegmentId)
                    ? task.currentSegmentId
                    : task.connectorId;
                string segmentKind = !string.IsNullOrWhiteSpace(task.currentSegmentKind)
                    ? task.currentSegmentKind
                    : unit.currentSegmentKind;
                if (!string.Equals(segmentKind, "BRIDGE", StringComparison.OrdinalIgnoreCase)
                    || string.IsNullOrWhiteSpace(segmentId)
                    || !segmentById.TryGetValue(segmentId, out SegmentDto segment)
                    || segment.deckPolygon == null || segment.deckPolygon.Length < 3) continue;

                // Do not score the entry/exit transition as a visual bridge
                // failure.  Simulation publishes the squad centre; wait until
                // that authority point is at least 10 gameplay units inside the
                // physical deck before checking all visible member roots/bounds.
                if (!PointInsideDeckWithMargin(unit.position2D, segment.deckPolygon, 10f)) continue;

                string key = unit.unitId + "|" + segmentId;
                if (!bridgeMembers.TryGetValue(key, out BridgeMemberRecord record))
                {
                    record = new BridgeMemberRecord
                    {
                        unitId = unit.unitId,
                        squadId = unit.squadId,
                        publicRouteId = task.routeId,
                        contractRouteId = task.contractRouteId,
                        segmentId = segmentId
                    };
                    bridgeMembers.Add(key, record);
                }
                record.expectedSamples += 1;
                record.latestAuthoritativeX = unit.position2D.x;
                record.latestAuthoritativeY = unit.position2D.y;

                if (!bridgeSquadMembers.TryGetValue(unit.squadId, out BridgeSquadMemberRecord squadRecord))
                {
                    squadRecord = new BridgeSquadMemberRecord
                    {
                        squadId = unit.squadId,
                        publicRouteId = task.routeId,
                        contractRouteId = task.contractRouteId
                    };
                    bridgeSquadMembers.Add(unit.squadId, squadRecord);
                }
                AddDistinct(squadRecord.segmentIds, segmentId);
                AddDistinct(squadRecord.expectedMemberIds, unit.unitId);

                Transform instance = presentation.unitRoot.Find("SIDE_ASSAULT_" + unit.unitId);
                if (instance == null || !instance.gameObject.activeInHierarchy)
                {
                    record.missingPresentationSamples += 1;
                    record.lastPresentationVisible = false;
                    continue;
                }
                PointDto presented = WorldToGameplay(instance.position);
                bool rootInside = PointInPolygonInclusive(presented, segment.deckPolygon);
                bool boundsInside = TryRendererBounds(instance, out Bounds bounds)
                    && BoundsCornersInsideDeck(bounds, segment.deckPolygon);
                record.presentedSamples += 1;
                record.lastPresentationVisible = true;
                record.samples += 1;
                AddDistinct(squadRecord.presentedDistinctIds, unit.unitId);
                if (!rootInside) record.rootOutsideDeckSamples += 1;
                if (!boundsInside) record.rendererBoundsOutsideDeckSamples += 1;
                record.latestPresentedX = presented.x;
                record.latestPresentedY = presented.y;
            }
        }

        private List<BridgeSquadMemberRecord> BuildBridgeSquadMemberRecords()
        {
            return bridgeSquadMembers.Values
                .OrderBy(value => value.squadId, StringComparer.Ordinal)
                .Select(value =>
                {
                    List<string> expected = value.expectedMemberIds
                        .Distinct(StringComparer.Ordinal)
                        .OrderBy(id => id, StringComparer.Ordinal)
                        .ToList();
                    List<string> presented = value.presentedDistinctIds
                        .Distinct(StringComparer.Ordinal)
                        .OrderBy(id => id, StringComparer.Ordinal)
                        .ToList();
                    var presentedSet = new HashSet<string>(presented, StringComparer.Ordinal);
                    List<string> missing = expected
                        .Where(id => !presentedSet.Contains(id))
                        .ToList();
                    return new BridgeSquadMemberRecord
                    {
                        squadId = value.squadId,
                        publicRouteId = value.publicRouteId,
                        contractRouteId = value.contractRouteId,
                        segmentIds = value.segmentIds
                            .Distinct(StringComparer.Ordinal)
                            .OrderBy(id => id, StringComparer.Ordinal)
                            .ToList(),
                        expectedMemberIds = expected,
                        expectedMemberCount = expected.Count,
                        presentedDistinctIds = presented,
                        presentedDistinctCount = presented.Count,
                        missingDistinctIds = missing,
                        missingDistinctCount = missing.Count
                    };
                }).ToList();
        }

        private static Dictionary<string, SideAssaultTaskDto> BuildTaskLookup(
            SideAssaultTaskDto[] tasks)
        {
            var result = new Dictionary<string, SideAssaultTaskDto>(StringComparer.Ordinal);
            foreach (SideAssaultTaskDto task in tasks ?? Array.Empty<SideAssaultTaskDto>())
            {
                if (task == null || string.IsNullOrWhiteSpace(task.squadId)
                    || result.ContainsKey(task.squadId)) continue;
                result.Add(task.squadId, task);
            }
            return result;
        }

        private static Dictionary<string, SegmentDto> BuildSegmentLookup(SegmentDto[] segments)
        {
            var result = new Dictionary<string, SegmentDto>(StringComparer.Ordinal);
            foreach (SegmentDto segment in segments ?? Array.Empty<SegmentDto>())
            {
                if (segment == null || string.IsNullOrWhiteSpace(segment.id)
                    || result.ContainsKey(segment.id)) continue;
                result.Add(segment.id, segment);
            }
            return result;
        }

        private static void AddDistinct(List<string> values, string value)
        {
            if (values == null || string.IsNullOrWhiteSpace(value)
                || values.Contains(value)) return;
            values.Add(value);
        }

        private static string ResolveEvidenceCaseId(SideAssaultGameplaySnapshotDto snapshot)
        {
            List<SideAssaultTaskDto> uniqueTasks = BuildTaskLookup(snapshot != null ? snapshot.tasks : null)
                .Values.ToList();
            if (uniqueTasks.Count >= 3) return "MULTI_SQUAD";
            if (uniqueTasks.Any(task => string.Equals(task.routeId, "MAIN", StringComparison.Ordinal)))
                return "MAIN_SINGLE";
            if (uniqueTasks.Any(task => string.Equals(task.routeId, "FLANK", StringComparison.Ordinal)))
                return "FLANK_SINGLE";
            return "UNASSIGNED";
        }

        private List<TaskRecord> BuildTaskRecords(SideAssaultGameplaySnapshotDto snapshot)
        {
            var positionBySquad = (snapshot.units ?? Array.Empty<SideAssaultLegacyUnitDto>())
                .Where(value => value != null && value.position2D != null
                    && !string.IsNullOrWhiteSpace(value.squadId))
                .GroupBy(value => value.squadId, StringComparer.Ordinal)
                .ToDictionary(
                    group => group.Key,
                    group => new PointDto
                    {
                        x = group.Average(value => value.position2D.x),
                        y = group.Average(value => value.position2D.y)
                    },
                    StringComparer.Ordinal);
            return (snapshot.tasks ?? Array.Empty<SideAssaultTaskDto>())
                .Where(value => value != null)
                .OrderBy(value => value.squadId, StringComparer.Ordinal)
                .Select(value =>
                {
                    PointDto point = null;
                    if (value.actualPosition != null)
                        point = new PointDto { x = value.actualPosition.x, y = value.actualPosition.y };
                    else if (!string.IsNullOrWhiteSpace(value.squadId))
                        positionBySquad.TryGetValue(value.squadId, out point);
                    return new TaskRecord
                    {
                        squadId = value.squadId,
                        role = value.role,
                        publicRouteId = value.routeId,
                        contractRouteId = value.contractRouteId,
                        status = value.status,
                        waypointIndex = value.waypointIndex,
                        waypointCount = value.waypointCount,
                        currentSegmentId = value.currentSegmentId,
                        currentSegmentKind = value.currentSegmentKind,
                        waitReason = value.waitReason,
                        arrivalSlotId = value.StableArrivalSlotId,
                        reachedGoal = value.StableReachedGoal,
                        x = point != null ? point.x : 0f,
                        y = point != null ? point.y : 0f
                    };
                }).ToList();
        }

        private void BuildOverlay()
        {
            overlayRoot = new GameObject("NO328 Live March Debug Overlay (Runtime Only)");
            overlayRoot.transform.SetParent(transform, false);
            Shader shader = Shader.Find("Universal Render Pipeline/Unlit") ?? Shader.Find("Unlit/Color");
            if (shader == null) return;
            overlayMaterial = new Material(shader) { name = "MAT_NO328_LIVE_MARCH_DEBUG_RUNTIME" };
            var nodeById = (contract.nodes ?? Array.Empty<NodeDto>())
                .Where(value => value != null && !string.IsNullOrWhiteSpace(value.id))
                .ToDictionary(value => value.id, value => value, StringComparer.Ordinal);
            foreach (RouteDto route in contract.routes ?? Array.Empty<RouteDto>())
            {
                if (route == null) continue;
                Vector3[] positions = (route.requiredNodeIds ?? Array.Empty<string>())
                    .Where(nodeById.ContainsKey)
                    .Select(id => GameplayToWorld(nodeById[id].point, 0.28f))
                    .ToArray();
                if (positions.Length < 2) continue;
                LineRenderer line = CreateLine("Contract Route " + route.id,
                    string.Equals(route.id, "YELLOW", StringComparison.OrdinalIgnoreCase)
                        ? new Color(1f, 0.78f, 0.12f, 0.92f)
                        : new Color(0.16f, 0.72f, 1f, 0.92f),
                    contractLineWidth);
                line.positionCount = positions.Length;
                line.SetPositions(positions);
            }
        }

        private void RefreshTraceLines()
        {
            foreach (SquadTraceRecord trace in traces.Values)
            {
                if (trace.trace.Count < 2) continue;
                if (!traceLines.TryGetValue(trace.squadId, out LineRenderer line))
                {
                    line = CreateLine("Simulation Trace " + trace.squadId,
                        new Color(1f, 1f, 1f, 0.96f), traceLineWidth);
                    traceLines.Add(trace.squadId, line);
                }
                Vector3[] positions = trace.trace.Select(value =>
                    GameplayToWorld(new PointDto { x = value.x, y = value.y }, 0.38f)).ToArray();
                line.positionCount = positions.Length;
                line.SetPositions(positions);
            }
        }

        private LineRenderer CreateLine(string objectName, Color color, float width)
        {
            GameObject value = new GameObject(objectName, typeof(LineRenderer));
            value.transform.SetParent(overlayRoot.transform, false);
            LineRenderer line = value.GetComponent<LineRenderer>();
            line.useWorldSpace = true;
            line.sharedMaterial = overlayMaterial;
            line.startColor = color;
            line.endColor = color;
            line.startWidth = width;
            line.endWidth = width;
            line.numCapVertices = 2;
            line.numCornerVertices = 2;
            line.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            line.receiveShadows = false;
            return line;
        }

        private Vector3 GameplayToWorld(PointDto point, float heightOffset)
        {
            Vector3 world = new Vector3(
                contract.coordinateMapping.worldOrigin.x
                    + point.x * contract.coordinateMapping.worldUnitsPerGameplayUnit,
                0f,
                contract.coordinateMapping.worldOrigin.z
                    - point.y * contract.coordinateMapping.worldUnitsPerGameplayUnit);
            if (groundSurface != null && groundSurface.TrySampleHeight(world, out float height, out _))
                world.y = height;
            world.y += heightOffset;
            return world;
        }

        private PointDto WorldToGameplay(Vector3 world)
        {
            float scale = Mathf.Max(0.0001f, contract.coordinateMapping.worldUnitsPerGameplayUnit);
            return new PointDto
            {
                x = (world.x - contract.coordinateMapping.worldOrigin.x) / scale,
                y = (contract.coordinateMapping.worldOrigin.z - world.z) / scale
            };
        }

        private bool BoundsCornersInsideDeck(Bounds bounds, PointDto[] deck)
        {
            Vector3 min = bounds.min;
            Vector3 max = bounds.max;
            Vector3[] corners =
            {
                new Vector3(min.x, min.y, min.z),
                new Vector3(min.x, min.y, max.z),
                new Vector3(max.x, min.y, min.z),
                new Vector3(max.x, min.y, max.z)
            };
            return corners.All(value => PointInPolygonInclusive(WorldToGameplay(value), deck));
        }

        private static bool TryRendererBounds(Transform root, out Bounds bounds)
        {
            Renderer[] renderers = root.GetComponentsInChildren<Renderer>(true)
                .Where(value => value.enabled && value.gameObject.activeInHierarchy)
                .ToArray();
            if (renderers.Length == 0)
            {
                bounds = default;
                return false;
            }
            bounds = renderers[0].bounds;
            for (int index = 1; index < renderers.Length; index++) bounds.Encapsulate(renderers[index].bounds);
            return true;
        }

        private static bool PointInPolygonInclusive(PointDto point, PointDto[] polygon)
        {
            const float epsilon = 0.001f;
            bool inside = false;
            for (int index = 0, previous = polygon.Length - 1; index < polygon.Length; previous = index++)
            {
                PointDto left = polygon[previous];
                PointDto right = polygon[index];
                float cross = (point.x - left.x) * (right.y - left.y)
                    - (point.y - left.y) * (right.x - left.x);
                float dot = (point.x - left.x) * (right.x - left.x)
                    + (point.y - left.y) * (right.y - left.y);
                float lengthSquared = (right.x - left.x) * (right.x - left.x)
                    + (right.y - left.y) * (right.y - left.y);
                if (Mathf.Abs(cross) <= epsilon && dot >= -epsilon && dot <= lengthSquared + epsilon)
                    return true;
                bool intersects = (right.y > point.y) != (left.y > point.y)
                    && point.x < (left.x - right.x) * (point.y - right.y)
                    / ((left.y - right.y) + Mathf.Epsilon) + right.x;
                if (intersects) inside = !inside;
            }
            return inside;
        }

        private static bool PointInsideDeckWithMargin(
            SideAssaultPoint2Dto point,
            PointDto[] polygon,
            float requiredMargin)
        {
            if (point == null || polygon == null || polygon.Length < 3) return false;
            var candidate = new PointDto { x = point.x, y = point.y };
            if (!PointInPolygonInclusive(candidate, polygon)) return false;
            float minimum = float.PositiveInfinity;
            for (int index = 0; index < polygon.Length; index++)
            {
                PointDto start = polygon[index];
                PointDto end = polygon[(index + 1) % polygon.Length];
                minimum = Mathf.Min(minimum, DistancePointToSegment(candidate, start, end));
            }
            return minimum + 0.001f >= requiredMargin;
        }

        private static float DistancePointToSegment(PointDto point, PointDto start, PointDto end)
        {
            float dx = end.x - start.x;
            float dy = end.y - start.y;
            float lengthSquared = dx * dx + dy * dy;
            if (lengthSquared <= Mathf.Epsilon)
                return Distance(point.x, point.y, start.x, start.y);
            float ratio = Mathf.Clamp01(((point.x - start.x) * dx + (point.y - start.y) * dy)
                / lengthSquared);
            return Distance(point.x, point.y, start.x + ratio * dx, start.y + ratio * dy);
        }

        private static float Distance(float x1, float y1, float x2, float y2)
        {
            return Mathf.Sqrt((x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1));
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
    }
}
