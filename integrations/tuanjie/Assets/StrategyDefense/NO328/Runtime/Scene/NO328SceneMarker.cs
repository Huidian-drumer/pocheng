using System;
using UnityEngine;

namespace StrategyDefense.NO328
{
    public enum NO328SceneMarkerKind
    {
        SceneAnchor = 0,
        ObjectiveCapture = 1,
        DeploymentZone = 2,
        AIAnchor = 3,
        CameraBound = 4,
        NavigationObstacle = 5,
        PlayableArea = 6,
        VillageDefenseArea = 7
    }

    /// <summary>
    /// A read-only scene binding generated from the canonical map definition.
    /// The transform is presentation data only; TypeScript remains authoritative.
    /// Keep this MonoBehaviour in its own same-named source file so the generated
    /// scene has a stable MonoScript reference in standalone player builds.
    /// </summary>
    public sealed class NO328SceneMarker : MonoBehaviour
    {
        public NO328SceneMarkerKind kind;
        public string markerId;
        public int sequenceIndex = -1;
        public Vector2 gameplayPosition;
        public Vector3 generatedWorldPosition;
        public float gameplayRadius;
        public Vector2[] gameplayPolygon = Array.Empty<Vector2>();
        public string sourceHierarchyPath;
        public string canonicalLayoutId;
        public string canonicalContentHash;
    }
}
