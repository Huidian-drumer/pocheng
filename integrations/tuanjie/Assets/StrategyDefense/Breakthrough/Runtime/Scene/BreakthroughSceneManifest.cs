using UnityEngine;

namespace StrategyDefense.Breakthrough
{
    /// <summary>
    /// Serialized handshake/evidence summary for the independent breakthrough
    /// scene. It deliberately contains no gameplay state.
    /// </summary>
    public sealed class BreakthroughSceneManifest : MonoBehaviour
    {
        public string task = "V1_NO328_CORE_VISIBLE_AND_STATION_LIVENESS_FIX";
        public string modeId;
        public string mapId;
        public string layoutId;
        public string mapLayoutVersion;
        public string contentHash;
        public string canonicalRelativePath;
        public string canonicalFileSha256;
        public string sourceProductionScene;
        public string originalTarboScene;
        public string originalTarboSceneSha256;
        public string environmentRootPath;
        public string groundLayerName;
        public int markerCount;
        public int groundMeshColliderCount;
        public bool sourceScenePreserved;
        public bool canonicalMirrorByteIdentical;
        public bool markerRoundTripPassed;
        public string knownLayoutConstraint;
    }
}
