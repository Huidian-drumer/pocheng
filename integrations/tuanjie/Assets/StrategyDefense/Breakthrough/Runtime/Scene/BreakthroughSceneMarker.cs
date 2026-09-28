using UnityEngine;

namespace StrategyDefense.Breakthrough
{
    public enum BreakthroughMarkerKind
    {
        DeploymentZone,
        Structure,
        DefenderAnchor,
        ApproachWaypoint,
        AttackStation,
        FootprintCorner,
        LineOfSightBlocker,
        CameraFocus
    }

    /// <summary>
    /// Read-only presentation marker generated from the canonical map binding.
    /// Markers never perform movement, damage, targeting or result resolution.
    /// </summary>
    public sealed class BreakthroughSceneMarker : MonoBehaviour
    {
        public BreakthroughMarkerKind kind;
        public string bindingId;
        public string sourceHierarchyPath;
        public float gameplayX;
        public float gameplayY;
        public float gameplayRadius;
        public int sequence;
        public string canonicalContentHash;
    }
}
