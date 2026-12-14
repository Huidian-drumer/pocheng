using UnityEngine;

namespace StrategyDefense.NO328OriginalRoadLiveMarch
{
    /// <summary>
    /// Read-only scene provenance.  It deliberately carries no gameplay logic;
    /// the values let a built Player prove that it was derived from the frozen
    /// clean scene and consumes the same route/sidecar identities as Simulation.
    /// </summary>
    public sealed class NO328OriginalRoadLiveMarchSceneManifest : MonoBehaviour
    {
        [Header("Protected scene provenance")]
        public string sourceScene;
        public string sourceSceneSha256;
        public string protectedProductionScene;
        public string protectedProductionSceneSha256;
        public string cleanProductionScene;
        public string cleanProductionSceneSha256;
        public string generatedScene;
        public int environmentRendererCount;
        public int activeEnabledEnvironmentRendererCount;

        [Header("Route contract")]
        public string contractAssetPath;
        public string contractId;
        public string contractVersion;
        public string contractHash;
        public bool permanentRouteGeometryCreated;

        [Header("Gameplay handshake")]
        public string modeId;
        public string mapId;
        public string layoutId;
        public string mapLayoutVersion;
        public string configId;
        public string configVersion;
        public string rulesBuildId;
        public string rulesBuildHash;
        public string bundleId;
        public string bundleHash;
        public string bundleFileSha256;

        [Header("Scope exclusions")]
        public bool aiEnabled;
        public bool damageEnabled;
        public bool scoringEnabled;
        public bool resultEnabled;
    }
}
