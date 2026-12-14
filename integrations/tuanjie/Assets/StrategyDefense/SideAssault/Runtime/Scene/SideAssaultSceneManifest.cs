using UnityEngine;

namespace StrategyDefense.SideAssault
{
    /// <summary>Serialized audit identity for the isolated side-assault scene.</summary>
    public sealed class SideAssaultSceneManifest : MonoBehaviour
    {
        public string modeId = "SIDE_ASSAULT_MODE_V1";
        public string mapId = "MAP01_FRONTIER_VILLAGE";
        public string sceneId = "SIDE_ASSAULT_MODE_V1";
        public string layoutId = "SIDE_ASSAULT_MODE_V1";
        public string mapLayoutVersion = "NO328_SIDE_ASSAULT_V1";
        public string mapHash;
        public string configId;
        public string configVersion;
        public string rulesBuildId;
        public string rulesBuildHash;
        public string bundleId;
        public string bundleHash;
        public string bundleFileSha256;
        public string sourceProductionScene;
        public bool sourceScenePreserved = true;
        public int sidecarPort = 4321;
        public string sidecarFileName = "no328-side-assault-gameplay-host.mjs";
        public string blueCampPrefab;
        public string redCorePrefab;
        public string cannonTowerPrefab;
        public string mainRouteId = "MAIN";
        public string flankRouteId = "FLANK";
        public bool crossConnectorVisible = true;
        public bool fourProductionRolePrefabsAssigned = true;
        public string defaultCameraCoverage = "BLUE_CAMP_TO_RED_CORE_WITH_CANNON_TOWER";
        public string[] disabledSourceProps;
    }
}
