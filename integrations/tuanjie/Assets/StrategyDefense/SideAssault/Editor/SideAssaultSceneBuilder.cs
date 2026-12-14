using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using StrategyDefense.G45;
using StrategyDefense.NO328;
using StrategyDefense.ToonyPeopleProduction;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;
using UnityEngine.UI;
using Debug = UnityEngine.Debug;

namespace StrategyDefense.SideAssault.Editor
{
    /// <summary>
    /// Produces an isolated SIDE_ASSAULT_MODE_V1 scene by copying the production
    /// NO328 environment.  The source scene and every Breakthrough artifact stay
    /// untouched; only Assets/StrategyDefense/SideAssault and its build folder
    /// are owned by this builder.
    /// </summary>
    public static class SideAssaultSceneBuilder
    {
        public const string SourceProductionScene =
            "Assets/StrategyDefense/NO328/Generated/Scenes/MAP01_FRONTIER_VILLAGE_NO328_PRODUCTION.unity";
        public const string OutputScene =
            "Assets/StrategyDefense/SideAssault/Generated/Scenes/SIDE_ASSAULT_MODE_V1.unity";

        private const string GeneratedRoot = "Assets/StrategyDefense/SideAssault/Generated";
        private const string SceneRoot = GeneratedRoot + "/Scenes";
        private const string MaterialRoot = GeneratedRoot + "/Materials";
        private const string FontPath =
            "Assets/StrategyDefense/G45/ThirdParty/NotoSansSC/NotoSansCJKsc-Regular.otf";
        private const string InfantryPrefab =
            "Assets/StrategyDefense/V1Characters/Generated/Prefabs/CHAR_Infantry_V1.prefab";
        private const string SpearmanPrefab =
            "Assets/StrategyDefense/V1Characters/Generated/Prefabs/CHAR_Spearman_V1.prefab";
        private const string ArcherPrefab =
            "Assets/StrategyDefense/V1Characters/Generated/Prefabs/CHAR_Archer_V1.prefab";
        private const string ShieldPrefab =
            "Assets/StrategyDefense/V1Characters/Generated/Prefabs/CHAR_Shield_V1.prefab";
        private const string BlueCampPrefab =
            "Assets/TARBO-TowerDefensePack/Prefabs/Towers/TB_Barracks_Lvl1.prefab";
        private const string RedCorePrefab =
            "Assets/TARBO-TowerDefensePack/Prefabs/Towers/TB_Barracks_Lvl3.prefab";
        private const string CannonTowerPrefab =
            "Assets/TARBO-TowerDefensePack/Prefabs/Towers/TB_CanonTower_Lvl3.prefab";
        private const string ConvertedStructuresMaterial =
            "Assets/StrategyDefense/NO328/Generated/Materials/MAT_NO328_Converted_Structures.mat";
        private const string ConvertedTowersMaterial =
            "Assets/StrategyDefense/NO328/Generated/Materials/MAT_NO328_Converted_Towers_Violet.mat";
        private const string BlueBannerMaterial =
            "Assets/StrategyDefense/NO328/Generated/Materials/MAT_NO328_Banner_Blue.mat";
        private const string RedBannerMaterial =
            "Assets/StrategyDefense/NO328/Generated/Materials/MAT_NO328_Banner_Red.mat";
        private const string ConvertedEnvironmentMaterial =
            "Assets/StrategyDefense/NO328/Generated/Materials/MAT_NO328_Converted_Environment.mat";
        private const string SidecarRelative =
            "dist-side-assault-bridge/no328-side-assault-gameplay-host.mjs";
        private const string ModeId = "SIDE_ASSAULT_MODE_V1";
        private const string MapId = "MAP01_FRONTIER_VILLAGE";
        private const string LayoutId = "SIDE_ASSAULT_MODE_V1";
        private const string MapLayoutVersion = "NO328_SIDE_ASSAULT_V1";
        private const string MapHash =
            "sha256:4f2c79db18cb0cb52c01b81a251a3b30eca082028293d1de1ab09b3e64e804f5";
        private const string ConfigId = "NO328_SIDE_ASSAULT_DEV_CONFIG_S0";
        private const string ConfigVersion = "1.0.0";
        private const string RulesBuildId = "NO328_SIDE_ASSAULT_RULES_BUILD_2026_10_08_V1";
        private const string RulesBuildHash =
            "sha256:8938ac089f28e109c2d866a335ceb8c5c5ef09f951027565fd95dd6050399ca7";
        private const string BundleId = "no328-side-assault-gameplay-host";

        // SIDE_ASSAULT_MODE_V1 is one coherent west-to-east battlefield. Both
        // exits leave the same attacker compound; legacy north/west deployment
        // flags are never presented as separate bases.
        private static readonly Vector2 BlueCampPoint = new Vector2(160f, 560f);
        private static readonly Vector2 RedCorePoint = new Vector2(1120f, 550f);
        private static readonly Vector2 CannonTowerPoint = new Vector2(900f, 430f);
        private static readonly Vector2[] MainRoad =
        {
            BlueCampPoint,
            new Vector2(160f, 500f),
            new Vector2(180f, 500f),
            new Vector2(360f, 400f),
            new Vector2(650f, 400f),
            new Vector2(835f, 430f),
            new Vector2(1055f, 530f),
            RedCorePoint
        };
        private static readonly Vector2[] FlankRoad =
        {
            BlueCampPoint,
            new Vector2(160f, 620f),
            new Vector2(180f, 620f),
            new Vector2(360f, 720f),
            new Vector2(650f, 760f),
            new Vector2(800f, 760f),
            new Vector2(930f, 700f),
            new Vector2(965f, 650f),
            new Vector2(1055f, 570f),
            RedCorePoint
        };
        private static readonly Vector2[] CrossConnector =
        {
            new Vector2(650f, 400f),
            new Vector2(650f, 470f),
            new Vector2(650f, 550f),
            new Vector2(650f, 650f),
            new Vector2(650f, 700f),
            new Vector2(650f, 760f)
        };

        private static Font font;
        private static Material blueRoadMaterial;
        private static Material flankRoadMaterial;
        private static Material connectorMaterial;
        private static Material blueHealthMaterial;
        private static Material redHealthMaterial;
        private static Material healthBackMaterial;
        private static Material groundPresentationMaterial;

        [Serializable]
        private sealed class WindowsBuildManifest
        {
            public string mode = "SIDE_ASSAULT_MODE_V1";
            public string generatedAtUtc;
            public string engineVersion;
            public string sourceScene;
            public string scene;
            public string executable;
            public string result;
            public double buildSeconds;
            public int errors;
            public int warnings;
            public string sidecar;
            public string sidecarSha256;
            public int sidecarPort = 4321;
            public string launcher;
            public string runtimeVideoPattern = "Evidence/NO328_SIDE_ASSAULT_真实连续流程_*.avi";
            public string runtimeMetricsPattern = "Evidence/NO328_SIDE_ASSAULT_WINDOWS_RUNTIME_METRICS_*.json";
        }

        [MenuItem("Strategy Defense/Side Assault/Build NO328 Side Assault Scene")]
        public static void BuildFromMenu()
        {
            BuildScene();
        }

        public static void BuildBatch()
        {
            try
            {
                BuildScene();
                EditorApplication.Exit(0);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                EditorApplication.Exit(2);
            }
        }

        [MenuItem("Strategy Defense/Side Assault/Build Windows Player")]
        public static void BuildWindowsFromMenu()
        {
            BuildWindows();
        }

        public static void BuildWindowsBatch()
        {
            try
            {
                BuildWindows();
                EditorApplication.Exit(0);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                EditorApplication.Exit(2);
            }
        }

        private static void BuildScene()
        {
            ValidateAssets();
            EnsureFolders();
            LoadSharedAssets();
            string sidecarSource = ValidateSidecar();
            string sidecarFileSha256 = Sha256(sidecarSource);
            string sidecarBundleHash = "sha256:" + sidecarFileSha256;

            string sourceAbsolute = AssetAbsolute(SourceProductionScene);
            string sourceShaBefore = Sha256(sourceAbsolute);
            if (AssetDatabase.LoadAssetAtPath<SceneAsset>(OutputScene) != null)
                AssetDatabase.DeleteAsset(OutputScene);
            if (!AssetDatabase.CopyAsset(SourceProductionScene, OutputScene))
                throw new InvalidOperationException("Unable to copy the NO328 production scene.");
            AssetDatabase.ImportAsset(OutputScene, ImportAssetOptions.ForceSynchronousImport);

            Scene scene = EditorSceneManager.OpenScene(OutputScene, OpenSceneMode.Single);
            string[] disabledSourceProps = DisableLegacyPresentation(scene);

            var root = new GameObject("SIDE_ASSAULT_MODE_V1");
            var runtimeRoot = Child(root.transform, "运行时");
            var battlefieldRoot = Child(root.transform, "单侧攻防战场");
            var routeRoot = Child(battlefieldRoot.transform, "路线");
            var attackerRoot = Child(root.transform, "攻击方营地");
            var defenderRoot = Child(root.transform, "防守方村落");
            var rolePreviewRoot = Child(attackerRoot.transform, "预备队");

            var ground = runtimeRoot.AddComponent<NO328GroundSurfaceRaycaster>();
            ground.requiredGroundLayerName = "Ground";
            if (!ground.ConfigureMaskFromRequiredLayer())
                throw new InvalidOperationException("The copied NO328 scene does not define the Ground layer.");

            CreateGameplayStrip(battlefieldRoot.transform, ground);
            CreateCentralRidge(battlefieldRoot.transform, "中央岩脊·西",
                new Vector2(490f, 550f), new Vector2(140f, 140f), ground);
            CreateCentralRidge(battlefieldRoot.transform, "中央岩脊·东",
                new Vector2(780f, 550f), new Vector2(80f, 140f), ground);
            CreateRoute(routeRoot.transform, "主路", MainRoad, blueRoadMaterial, 2.25f, ground);
            CreateRoute(routeRoot.transform, "侧路", FlankRoad, flankRoadMaterial, 2.25f, ground);
            CreateRoute(routeRoot.transform, "转向连接线", CrossConnector,
                connectorMaterial, 1.45f, ground);
            CreateBoundRouteStages(routeRoot.transform, ground);
            CreateWorldLabel(routeRoot.transform, "主路", new Vector2(625f, 400f), ground,
                new Color(0.34f, 0.86f, 1f, 1f), 1.05f);
            CreateWorldLabel(routeRoot.transform, "侧路", new Vector2(625f, 760f), ground,
                new Color(1f, 0.72f, 0.24f, 1f), 1.05f);
            CreateWorldLabel(routeRoot.transform, "转向连接线", new Vector2(650f, 575f), ground,
                new Color(0.72f, 0.96f, 0.54f, 1f), 0.72f);

            SideAssaultStructureAnchor blueCamp = CreateStructure(
                attackerRoot.transform, "BLUE_CAMP", "蓝方营地", BlueCampPoint,
                BlueCampPrefab, ConvertedStructuresMaterial, BlueBannerMaterial,
                blueHealthMaterial, 0.9f, 180f, ground);
            SideAssaultStructureAnchor redCore = CreateStructure(
                defenderRoot.transform, "RED_CORE", "红方核心", RedCorePoint,
                RedCorePrefab, ConvertedTowersMaterial, RedBannerMaterial,
                redHealthMaterial, 0.94f, 90f, ground);
            SideAssaultStructureAnchor cannonTower = CreateStructure(
                defenderRoot.transform, "CANNON_TOWER", "炮塔", CannonTowerPoint,
                CannonTowerPrefab, ConvertedTowersMaterial, RedBannerMaterial,
                redHealthMaterial, 1f, 225f, ground);
            CreateVillageProp(defenderRoot.transform, "RED_VILLAGE_SUPPORT_A",
                new Vector2(1190f, 455f), 0.62f, 120f, ground);
            CreateVillageProp(defenderRoot.transform, "RED_VILLAGE_SUPPORT_B",
                new Vector2(1190f, 650f), 0.62f, 55f, ground);
            CreateExitGate(attackerRoot.transform, "主路出口", new Vector2(160f, 500f), ground);
            CreateExitGate(attackerRoot.transform, "侧路出口", new Vector2(160f, 620f), ground);

            BuildFourRolePreview(rolePreviewRoot.transform, ground);
            ValidateSceneBindings(root.transform, battlefieldRoot.transform);
            Camera camera = BuildCamera(root.transform, ground);
            SideAssaultChineseHud hud = BuildHud(runtimeRoot.transform);

            var presentation = runtimeRoot.AddComponent<SideAssaultPresentationController>();
            presentation.groundSurface = ground;
            presentation.infantryPrefab = Load<GameObject>(InfantryPrefab);
            presentation.spearmanPrefab = Load<GameObject>(SpearmanPrefab);
            presentation.archerPrefab = Load<GameObject>(ArcherPrefab);
            presentation.shieldPrefab = Load<GameObject>(ShieldPrefab);
            presentation.blueCamp = blueCamp;
            presentation.redCore = redCore;
            presentation.cannonTower = cannonTower;

            var evidence = runtimeRoot.AddComponent<G45RuntimeEvidence>();
            evidence.videoFramesPerSecond = 8;
            evidence.videoJpegQuality = 72;
            evidence.forceWindowsEvidenceResolution = true;
            evidence.ConfigureOutputProfile(
                "NO328_SIDE_ASSAULT_真实连续流程_01.avi",
                "NO328_SIDE_ASSAULT_WINDOWS_RUNTIME_METRICS_01.json");

            var bridge = runtimeRoot.AddComponent<SideAssaultGameplayBridgeClient>();
            bridge.bridgeBaseUrl = "http://127.0.0.1:4321";
            bridge.autoLaunchWindowsSidecar = true;
            bridge.presentation = presentation;
            bridge.hud = hud;
            bridge.cameraController = camera.GetComponent<G45CameraController>();
            bridge.runtimeEvidence = evidence;
            bridge.expectedMapId = MapId;
            bridge.expectedLayoutId = LayoutId;
            bridge.expectedMapLayoutVersion = MapLayoutVersion;
            bridge.expectedMapHash = MapHash;
            bridge.expectedConfigId = ConfigId;
            bridge.expectedConfigVersion = ConfigVersion;
            bridge.expectedRulesBuildId = RulesBuildId;
            bridge.expectedRulesBuildHash = RulesBuildHash;
            bridge.expectedBundleId = BundleId;
            bridge.expectedBundleHash = sidecarBundleHash;
            bridge.expectedBundleFileSha256 = sidecarFileSha256;

            var manifest = root.AddComponent<SideAssaultSceneManifest>();
            manifest.sourceProductionScene = SourceProductionScene;
            manifest.blueCampPrefab = BlueCampPrefab;
            manifest.redCorePrefab = RedCorePrefab;
            manifest.cannonTowerPrefab = CannonTowerPrefab;
            manifest.mapHash = MapHash;
            manifest.configId = ConfigId;
            manifest.configVersion = ConfigVersion;
            manifest.rulesBuildId = RulesBuildId;
            manifest.rulesBuildHash = RulesBuildHash;
            manifest.bundleId = BundleId;
            manifest.bundleHash = sidecarBundleHash;
            manifest.bundleFileSha256 = sidecarFileSha256;
            manifest.disabledSourceProps = disabledSourceProps;

            EditorSceneManager.MarkSceneDirty(scene);
            if (!EditorSceneManager.SaveScene(scene, OutputScene))
                throw new IOException("Unable to save the isolated side-assault scene.");
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();

            string sourceShaAfter = Sha256(sourceAbsolute);
            if (!string.Equals(sourceShaBefore, sourceShaAfter, StringComparison.Ordinal))
                throw new InvalidDataException("The preserved NO328 source scene changed during the build.");
            Debug.Log("[SIDE_ASSAULT_SCENE_READY] " + OutputScene
                + " sourceSha256=" + sourceShaAfter);
        }

        private static void BuildWindows()
        {
            BuildScene();
            string sidecarSource = ValidateSidecar();

            EditorBuildSettingsScene[] previousScenes = EditorBuildSettings.scenes;
            try
            {
                EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(OutputScene, true) };
                if (!EditorUserBuildSettings.SwitchActiveBuildTarget(
                        BuildTargetGroup.Standalone, BuildTarget.StandaloneWindows64))
                    throw new InvalidOperationException("Unable to switch to Windows x86_64.");

                string output = Path.Combine(ProjectRoot(), "Builds", "NO328SideAssaultV1");
                Directory.CreateDirectory(output);
                string executable = Path.Combine(output, "StrategyDefenseSideAssault.exe");
                Stopwatch timer = Stopwatch.StartNew();
                BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
                {
                    scenes = new[] { OutputScene },
                    locationPathName = executable,
                    target = BuildTarget.StandaloneWindows64,
                    targetGroup = BuildTargetGroup.Standalone,
                    options = BuildOptions.None
                });
                timer.Stop();
                if (report.summary.result != BuildResult.Succeeded)
                    throw new InvalidOperationException("Side-assault Windows build failed: "
                        + report.summary.result);

                string packagedSidecar = PackageSidecar(output, sidecarSource);
                string launcher = WriteLauncher(output);
                var manifest = new WindowsBuildManifest
                {
                    generatedAtUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                    engineVersion = Application.unityVersion,
                    sourceScene = SourceProductionScene,
                    scene = OutputScene,
                    executable = executable,
                    result = report.summary.result.ToString(),
                    buildSeconds = timer.Elapsed.TotalSeconds,
                    errors = report.summary.totalErrors,
                    warnings = report.summary.totalWarnings,
                    sidecar = packagedSidecar,
                    sidecarSha256 = Sha256(packagedSidecar),
                    launcher = launcher
                };
                File.WriteAllText(
                    Path.Combine(output, "NO328_SIDE_ASSAULT_V1_WINDOWS_BUILD.json"),
                    JsonUtility.ToJson(manifest, true),
                    new UTF8Encoding(false));
                Debug.Log("[SIDE_ASSAULT_WINDOWS_BUILD_READY] " + executable);
            }
            finally
            {
                EditorBuildSettings.scenes = previousScenes;
            }
        }

        private static string[] DisableLegacyPresentation(Scene scene)
        {
            var disabled = new List<string>();
            string[] exactNames =
            {
                "NO328 Live Gameplay Presentation Runtime",
                "Gameplay Presentation Markers - Scene Export Authority",
                "Deployment Zones - Read-only Snapshot Presentation",
                "Main Camera - NO328 Orthographic Battle View"
            };
            foreach (GameObject go in scene.GetRootGameObjects()
                         .SelectMany(root => root.GetComponentsInChildren<Transform>(true))
                         .Select(value => value.gameObject))
            {
                bool legacyMarker = go.name.StartsWith("ObjectiveCapture_", StringComparison.Ordinal)
                    || go.name.StartsWith("DeploymentZone_", StringComparison.Ordinal);
                if (legacyMarker || exactNames.Contains(go.name))
                {
                    go.SetActive(false);
                    disabled.Add("LEGACY_PRESENTATION/" + go.name);
                }
            }

            GameObject productionRoot = scene.GetRootGameObjects().FirstOrDefault(value =>
                string.Equals(value.name, "MAP01_FRONTIER_VILLAGE_NO328_PRODUCTION",
                    StringComparison.Ordinal));
            Transform environment = productionRoot != null
                ? productionRoot.transform.Find("NO328 Rush River Environment - Preserved Source Copy")
                : null;
            if (environment == null)
                throw new InvalidDataException("Copied NO328 environment root is missing.");

            // Clear only source display families that conflict with the controlled
            // gameplay strip. Ground/terrain stays intact, as does edge nature.
            DisableGroupChildrenInside(environment.Find("Towers"), 80f, 1220f, 300f, 820f, disabled);
            DisableGroupChildrenInside(environment.Find("Structures"), 80f, 1220f, 300f, 820f, disabled);
            DisableGroupChildrenInside(environment.Find("Flag"), 80f, 1220f, 300f, 820f, disabled);
            DisableGroupChildrenInside(environment.Find("Trees"), 105f, 1185f, 330f, 805f, disabled);
            DisableGroupChildrenInside(environment.Find("Rocks"), 105f, 1185f, 330f, 805f, disabled);
            return disabled.Distinct(StringComparer.Ordinal).OrderBy(value => value, StringComparer.Ordinal).ToArray();
        }

        private static void DisableGroupChildrenInside(
            Transform group,
            float minX,
            float maxX,
            float minY,
            float maxY,
            ICollection<string> disabled)
        {
            if (group == null) return;
            foreach (Transform child in group.Cast<Transform>().ToArray())
            {
                Renderer[] renderers = child.GetComponentsInChildren<Renderer>(true);
                if (renderers.Length == 0) continue;
                Bounds bounds = renderers[0].bounds;
                for (int index = 1; index < renderers.Length; index++) bounds.Encapsulate(renderers[index].bounds);
                Vector2 gameplay = WorldToGameplay(bounds.center);
                if (gameplay.x < minX || gameplay.x > maxX || gameplay.y < minY || gameplay.y > maxY)
                    continue;
                foreach (Renderer renderer in renderers) renderer.enabled = false;
                foreach (Collider collider in child.GetComponentsInChildren<Collider>(true))
                    collider.enabled = false;
                child.gameObject.SetActive(false);
                disabled.Add(group.name + "/" + child.name + " @ "
                    + gameplay.x.ToString("F1", CultureInfo.InvariantCulture) + ","
                    + gameplay.y.ToString("F1", CultureInfo.InvariantCulture));
            }
        }

        private static Vector2 WorldToGameplay(Vector3 world)
        {
            return new Vector2(
                (world.x - SideAssaultMapProjection.WorldOrigin.x)
                    / SideAssaultMapProjection.WorldUnitsPerGameplayUnit,
                (SideAssaultMapProjection.WorldOrigin.z - world.z)
                    / SideAssaultMapProjection.WorldUnitsPerGameplayUnit);
        }

        private static Camera BuildCamera(Transform parent, NO328GroundSurfaceRaycaster ground)
        {
            var go = new GameObject("Side Assault Main Camera - Both Camps Visible",
                typeof(Camera), typeof(AudioListener), typeof(G45CameraController));
            go.tag = "MainCamera";
            go.transform.SetParent(parent, false);
            Camera camera = go.GetComponent<Camera>();
            camera.orthographic = true;
            camera.orthographicSize = 25f;
            camera.nearClipPlane = 0.1f;
            camera.farClipPlane = 500f;
            camera.clearFlags = CameraClearFlags.Skybox;
            camera.rect = new Rect(0f, 178f / 720f, 1f, (640f - 178f) / 720f);
            Vector3 focus = SideAssaultMapProjection.GameplayToWorld(650f, 550f, ground, 0f);
            // Looking north keeps gameplay X horizontal on screen, so the battle
            // reads immediately as blue-left versus red-right.
            go.transform.rotation = Quaternion.Euler(57f, 0f, 0f);
            go.transform.position = focus - go.transform.forward * 110f;

            G45CameraController controller = go.GetComponent<G45CameraController>();
            controller.controlledCamera = camera;
            controller.homeTarget = focus;
            controller.battleOrthographicSize = 25f;
            controller.overviewOrthographicSize = 43f;
            controller.minOrthographicSize = 16f;
            controller.maxOrthographicSize = 48f;
            controller.xLimits = new Vector2(-80f, 30f);
            controller.zLimits = new Vector2(-48f, -15f);
            controller.dragWorldPerPixel = 0.05f;
            return camera;
        }

        private static SideAssaultChineseHud BuildHud(Transform parent)
        {
            GameObject eventSystem = new GameObject("Side Assault EventSystem",
                typeof(EventSystem), typeof(StandaloneInputModule));
            eventSystem.transform.SetParent(parent, false);

            GameObject canvasObject = new GameObject("Side Assault Chinese HUD",
                typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster),
                typeof(SideAssaultChineseHud));
            canvasObject.transform.SetParent(parent, false);
            Canvas canvas = canvasObject.GetComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            canvas.sortingOrder = 40;
            CanvasScaler scaler = canvasObject.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1280f, 720f);
            scaler.matchWidthOrHeight = 0.5f;
            SideAssaultChineseHud hud = canvasObject.GetComponent<SideAssaultChineseHud>();

            RectTransform top = Panel(canvasObject.transform, "HUD_TOP_BAR",
                new Color(0.018f, 0.065f, 0.11f, 0.94f));
            SetRect(top, 0f, 640f, 1280f, 80f);
            hud.titleText = Label(top, "HUD_TITLE", "破城推进", 28, TextAnchor.MiddleLeft,
                new Rect(24f, 12f, 175f, 56f));
            hud.objectiveText = Label(top, "HUD_OBJECTIVE", "突破防线，摧毁敌方核心", 19,
                TextAnchor.MiddleLeft, new Rect(205f, 14f, 340f, 52f));
            hud.phaseText = Label(top, "HUD_PHASE", "整备", 21, TextAnchor.MiddleCenter,
                new Rect(550f, 14f, 130f, 52f));
            hud.clockText = Label(top, "HUD_CLOCK", "00:00", 32, TextAnchor.MiddleCenter,
                new Rect(680f, 10f, 150f, 60f));
            hud.routeStateText = Label(top, "HUD_ROUTE_STATE", "角色：未选择　路线：未选择", 18,
                TextAnchor.MiddleRight, new Rect(835f, 14f, 420f, 52f));

            RectTransform bottom = Panel(canvasObject.transform, "HUD_BOTTOM_BAR",
                new Color(0.018f, 0.065f, 0.11f, 0.95f));
            SetRect(bottom, 0f, 0f, 1280f, 178f);
            hud.infantryButton = Button(bottom, "BTN_ROLE_INFANTRY", new Rect(16f, 18f, 84f, 104f),
                out hud.infantryText);
            hud.spearmanButton = Button(bottom, "BTN_ROLE_SPEARMAN", new Rect(108f, 18f, 84f, 104f),
                out hud.spearmanText);
            hud.archerButton = Button(bottom, "BTN_ROLE_ARCHER", new Rect(200f, 18f, 84f, 104f),
                out hud.archerText);
            hud.shieldButton = Button(bottom, "BTN_ROLE_SHIELD", new Rect(292f, 18f, 84f, 104f),
                out hud.shieldText);
            hud.infantryText.text = "步兵\n近战突击";
            hud.spearmanText.text = "长枪兵\n破阵";
            hud.archerText.text = "弓兵\n远程";
            hud.shieldText.text = "盾兵\n掩护";
            Label(bottom, "HUD_ROLE_CAPTION", "选择角色", 16, TextAnchor.MiddleCenter,
                new Rect(16f, 132f, 360f, 32f));

            hud.mainRouteButton = Button(bottom, "BTN_ROUTE_MAIN", new Rect(398f, 89f, 88f, 44f),
                out Text mainRoute);
            mainRoute.text = "主路";
            hud.flankRouteButton = Button(bottom, "BTN_ROUTE_FLANK", new Rect(494f, 89f, 88f, 44f),
                out Text flankRoute);
            flankRoute.text = "侧路";
            hud.sortieButton = Button(bottom, "BTN_SORTIE", new Rect(398f, 24f, 184f, 54f),
                out Text sortie);
            sortie.text = "出战";

            hud.advanceButton = Button(bottom, "BTN_ADVANCE", new Rect(608f, 24f, 98f, 54f),
                out Text advance);
            advance.text = "进攻";
            hud.attackTowerButton = Button(bottom, "BTN_ATTACK_TOWER", new Rect(714f, 24f, 98f, 54f),
                out Text attackTower);
            attackTower.text = "攻塔";
            hud.rallyButton = Button(bottom, "BTN_RALLY", new Rect(820f, 24f, 98f, 54f),
                out Text rally);
            rally.text = "集结";
            hud.turnButton = Button(bottom, "BTN_TURN", new Rect(926f, 24f, 98f, 54f),
                out Text turn);
            turn.text = "转向";
            hud.retreatButton = Button(bottom, "BTN_RETREAT", new Rect(1032f, 24f, 98f, 54f),
                out Text retreat);
            retreat.text = "撤回";

            hud.startButton = Button(bottom, "BTN_START", new Rect(608f, 91f, 94f, 42f), out Text start);
            start.text = "开始";
            hud.returnBattleButton = Button(bottom, "BTN_RETURN_BATTLE", new Rect(710f, 91f, 132f, 42f),
                out Text returnBattle);
            returnBattle.text = "回到战场";
            hud.overviewButton = Button(bottom, "BTN_MAP_OVERVIEW", new Rect(850f, 91f, 132f, 42f),
                out Text overview);
            overview.text = "地图总览";
            hud.restartButton = Button(bottom, "BTN_RESTART", new Rect(990f, 91f, 140f, 42f),
                out Text restart);
            restart.text = "重新开始";

            hud.messageText = Label(canvasObject.transform, "HUD_MESSAGE", string.Empty, 18,
                TextAnchor.MiddleCenter, new Rect(370f, 184f, 540f, 40f));
            hud.messageText.color = new Color(1f, 0.9f, 0.48f, 1f);
            RectTransform result = Panel(canvasObject.transform, "HUD_RESULT_PANEL",
                new Color(0.015f, 0.05f, 0.08f, 0.96f));
            SetRect(result, 400f, 245f, 480f, 220f);
            hud.resultPanel = result.gameObject;
            hud.resultText = Label(result, "HUD_RESULT_TEXT", string.Empty, 28,
                TextAnchor.MiddleCenter, new Rect(24f, 24f, 432f, 172f));
            result.gameObject.SetActive(false);
            return hud;
        }

        private static SideAssaultStructureAnchor CreateStructure(
            Transform parent,
            string id,
            string chineseLabel,
            Vector2 gameplay,
            string prefabPath,
            string convertedMaterialPath,
            string factionMaterialPath,
            Material healthMaterial,
            float scale,
            float yaw,
            NO328GroundSurfaceRaycaster ground)
        {
            string boundName = id == "CANNON_TOWER" ? "主路防御炮塔"
                : (id == "RED_CORE" ? "核心" : "营地主体");
            GameObject anchor = Child(parent, boundName);
            anchor.transform.position = SideAssaultMapProjection.GameplayToWorld(
                gameplay.x, gameplay.y, ground, 0.04f);
            GameObject prefab = Load<GameObject>(prefabPath);
            GameObject visual = PrefabUtility.InstantiatePrefab(prefab, anchor.transform) as GameObject;
            if (visual == null) throw new InvalidOperationException("Unable to instantiate: " + prefabPath);
            visual.name = Path.GetFileNameWithoutExtension(prefabPath) + " - Live Visual";
            visual.transform.localPosition = Vector3.zero;
            visual.transform.localRotation = Quaternion.Euler(0f, yaw, 0f);
            visual.transform.localScale = Vector3.one * scale;
            Material converted = Load<Material>(convertedMaterialPath);
            foreach (Renderer renderer in visual.GetComponentsInChildren<Renderer>(true))
            {
                renderer.enabled = true;
                int slots = Mathf.Max(1, renderer.sharedMaterials.Length);
                renderer.sharedMaterials = Enumerable.Repeat(converted, slots).ToArray();
                renderer.shadowCastingMode = ShadowCastingMode.On;
                renderer.receiveShadows = true;
            }
            // Gameplay collision/navigation is authoritative in the sidecar.
            // Scene buildings are visual targets and must never add air walls.
            foreach (Collider collider in visual.GetComponentsInChildren<Collider>(true))
                collider.enabled = false;

            Material faction = Load<Material>(factionMaterialPath);
            CreateFactionPylon(anchor.transform, "Faction Banner Left", new Vector3(-3.1f, 2.5f, 0f), faction);
            CreateFactionPylon(anchor.transform, "Faction Banner Right", new Vector3(3.1f, 2.5f, 0f), faction);
            CreateWorldLabelAtWorld(anchor.transform, chineseLabel,
                anchor.transform.position + Vector3.up * (id == "CANNON_TOWER" ? 8.5f : 7.4f),
                id == "BLUE_CAMP" ? new Color(0.35f, 0.88f, 1f, 1f) : new Color(1f, 0.48f, 0.35f, 1f),
                1f);
            Transform fill = CreateHealthBar(anchor.transform, healthMaterial,
                id == "CANNON_TOWER" ? 7.4f : 6.25f);
            TextMesh status = CreateWorldLabelAtWorld(anchor.transform, string.Empty,
                anchor.transform.position + Vector3.up * (id == "CANNON_TOWER" ? 9.4f : 8.3f),
                Color.white, 0.55f);
            var structure = anchor.AddComponent<SideAssaultStructureAnchor>();
            structure.structureId = id;
            structure.healthFill = fill;
            structure.statusLabel = status;
            return structure;
        }

        private static void BuildFourRolePreview(Transform parent, NO328GroundSurfaceRaycaster ground)
        {
            GameObject reserve = Child(parent, "Fenced Reserve Display - 预备队未出战");
            Vector3 reserveCenter = SideAssaultMapProjection.GameplayToWorld(108f, 560f, ground, 0.09f);
            GameObject pad = GameObject.CreatePrimitive(PrimitiveType.Cube);
            pad.name = "Blue Reserve Display Pad";
            pad.transform.SetParent(reserve.transform, true);
            pad.transform.position = reserveCenter;
            pad.transform.localScale = new Vector3(4.4f, 0.08f, 11f);
            UnityEngine.Object.DestroyImmediate(pad.GetComponent<Collider>());
            pad.GetComponent<Renderer>().sharedMaterial = blueRoadMaterial;
            CreateReserveFence(reserve.transform, reserveCenter, new Vector3(4.8f, 0.7f, 0.15f),
                new Vector3(0f, 0.35f, -5.6f));
            CreateReserveFence(reserve.transform, reserveCenter, new Vector3(4.8f, 0.7f, 0.15f),
                new Vector3(0f, 0.35f, 5.6f));
            CreateReserveFence(reserve.transform, reserveCenter, new Vector3(0.15f, 0.7f, 11.2f),
                new Vector3(-2.45f, 0.35f, 0f));
            CreateWorldLabelAtWorld(reserve.transform, "预备队 · 未出战",
                reserveCenter + Vector3.up * 3.3f,
                new Color(0.55f, 0.92f, 1f, 1f), 0.62f);

            string[] paths = { InfantryPrefab, SpearmanPrefab, ArcherPrefab, ShieldPrefab };
            string[] labels = { "步兵", "长枪兵", "弓兵", "盾兵" };
            Vector2[] points =
            {
                new Vector2(98f, 525f),
                new Vector2(118f, 525f),
                new Vector2(98f, 590f),
                new Vector2(118f, 590f)
            };
            for (int index = 0; index < paths.Length; index++)
            {
                GameObject instance = PrefabUtility.InstantiatePrefab(Load<GameObject>(paths[index]), parent)
                    as GameObject;
                if (instance == null) throw new InvalidOperationException("Unable to instantiate role: " + paths[index]);
                instance.name = "RESERVE DISPLAY - NOT DEPLOYED - " + labels[index];
                instance.transform.position = SideAssaultMapProjection.GameplayToWorld(
                    points[index].x, points[index].y, ground, 0.04f);
                instance.transform.rotation = Quaternion.Euler(0f, 200f, 0f);
                UnitPresentation unit = instance.GetComponent<UnitPresentation>()
                    ?? instance.GetComponentInChildren<UnitPresentation>(true);
                if (unit == null) throw new InvalidDataException("Role prefab lacks UnitPresentation: " + paths[index]);
                unit.SetFaction(FactionVisual.Blue);
                unit.PlayState(UnitAnimationState.Idle);
                unit.SetAutomaticDistanceUpdates(false);
                foreach (Collider collider in instance.GetComponentsInChildren<Collider>(true))
                    collider.enabled = false;
            }
        }

        private static void CreateReserveFence(
            Transform parent,
            Vector3 center,
            Vector3 scale,
            Vector3 offset)
        {
            GameObject fence = GameObject.CreatePrimitive(PrimitiveType.Cube);
            fence.name = "Reserve Display Fence";
            fence.transform.SetParent(parent, true);
            fence.transform.position = center + offset;
            fence.transform.localScale = scale;
            UnityEngine.Object.DestroyImmediate(fence.GetComponent<Collider>());
            fence.GetComponent<Renderer>().sharedMaterial = Load<Material>(BlueBannerMaterial);
        }

        private static void CreateGameplayStrip(Transform parent, NO328GroundSurfaceRaycaster ground)
        {
            GameObject strip = Child(parent, "Controlled Dirt And Grass Battlefield Strip");
            const float tileGameplaySize = 120f;
            for (int column = 0; column < 9; column++)
            {
                for (int row = 0; row < 4; row++)
                {
                    float gameX = 160f + column * tileGameplaySize;
                    float gameY = 390f + row * tileGameplaySize;
                    Vector3 world = SideAssaultMapProjection.GameplayToWorld(gameX, gameY, ground, 0.015f);
                    GameObject tile = GameObject.CreatePrimitive(PrimitiveType.Cube);
                    tile.name = "Battlefield Ground Tile " + column + "-" + row;
                    tile.transform.SetParent(strip.transform, true);
                    tile.transform.position = world;
                    float worldSize = tileGameplaySize * SideAssaultMapProjection.WorldUnitsPerGameplayUnit;
                    tile.transform.localScale = new Vector3(worldSize + 0.12f, 0.08f, worldSize + 0.12f);
                    UnityEngine.Object.DestroyImmediate(tile.GetComponent<Collider>());
                    Renderer renderer = tile.GetComponent<Renderer>();
                    renderer.sharedMaterial = groundPresentationMaterial;
                    renderer.shadowCastingMode = ShadowCastingMode.Off;
                    renderer.receiveShadows = true;
                }
            }
        }

        private static void CreateCentralRidge(
            Transform parent,
            string name,
            Vector2 center,
            Vector2 gameplaySize,
            NO328GroundSurfaceRaycaster ground)
        {
            GameObject ridge = Child(parent, name);
            Vector3 worldCenter = SideAssaultMapProjection.GameplayToWorld(
                center.x, center.y, ground, 0.02f);

            // This low earthen footprint mirrors the authoritative navigation /
            // line-of-sight obstacle without adding a second physics authority.
            GameObject footprint = GameObject.CreatePrimitive(PrimitiveType.Cube);
            footprint.name = "权威阻挡范围（仅显示）";
            footprint.transform.SetParent(ridge.transform, true);
            footprint.transform.position = worldCenter + Vector3.up * 0.12f;
            footprint.transform.localScale = new Vector3(
                gameplaySize.x * SideAssaultMapProjection.WorldUnitsPerGameplayUnit,
                0.24f,
                gameplaySize.y * SideAssaultMapProjection.WorldUnitsPerGameplayUnit);
            UnityEngine.Object.DestroyImmediate(footprint.GetComponent<Collider>());
            Renderer footprintRenderer = footprint.GetComponent<Renderer>();
            footprintRenderer.sharedMaterial = groundPresentationMaterial;
            footprintRenderer.shadowCastingMode = ShadowCastingMode.Off;
            footprintRenderer.receiveShadows = true;

            Vector3[] offsets =
            {
                new Vector3(-0.22f, 0f, -0.18f),
                new Vector3(0.18f, 0f, 0.16f),
                new Vector3(0.02f, 0f, -0.02f)
            };
            for (int index = 0; index < offsets.Length; index++)
            {
                GameObject rock = GameObject.CreatePrimitive(PrimitiveType.Sphere);
                rock.name = "低矮岩石标记 " + (index + 1).ToString("00");
                rock.transform.SetParent(ridge.transform, true);
                rock.transform.position = worldCenter + new Vector3(
                    offsets[index].x * gameplaySize.x
                        * SideAssaultMapProjection.WorldUnitsPerGameplayUnit,
                    0.42f,
                    offsets[index].z * gameplaySize.y
                        * SideAssaultMapProjection.WorldUnitsPerGameplayUnit);
                float width = Mathf.Min(2.2f,
                    gameplaySize.x * SideAssaultMapProjection.WorldUnitsPerGameplayUnit * 0.22f);
                rock.transform.localScale = new Vector3(width, 0.72f, width * 0.82f);
                UnityEngine.Object.DestroyImmediate(rock.GetComponent<Collider>());
                Renderer renderer = rock.GetComponent<Renderer>();
                renderer.sharedMaterial = groundPresentationMaterial;
                renderer.shadowCastingMode = ShadowCastingMode.On;
                renderer.receiveShadows = true;
            }
        }

        private static void CreateVillageProp(
            Transform parent,
            string name,
            Vector2 gameplay,
            float scale,
            float yaw,
            NO328GroundSurfaceRaycaster ground)
        {
            GameObject anchor = Child(parent, name);
            anchor.transform.position = SideAssaultMapProjection.GameplayToWorld(
                gameplay.x, gameplay.y, ground, 0.04f);
            GameObject visual = PrefabUtility.InstantiatePrefab(
                Load<GameObject>(BlueCampPrefab), anchor.transform) as GameObject;
            if (visual == null) throw new InvalidOperationException("Unable to instantiate red village support.");
            visual.transform.localPosition = Vector3.zero;
            visual.transform.localRotation = Quaternion.Euler(0f, yaw, 0f);
            visual.transform.localScale = Vector3.one * scale;
            Material converted = Load<Material>(ConvertedTowersMaterial);
            foreach (Renderer renderer in visual.GetComponentsInChildren<Renderer>(true))
            {
                int slots = Mathf.Max(1, renderer.sharedMaterials.Length);
                renderer.sharedMaterials = Enumerable.Repeat(converted, slots).ToArray();
                renderer.enabled = true;
            }
            foreach (Collider collider in visual.GetComponentsInChildren<Collider>(true))
                collider.enabled = false;
            CreateFactionPylon(anchor.transform, name + " Banner", new Vector3(2.8f, 2.4f, 0f),
                Load<Material>(RedBannerMaterial));
        }

        private static void CreateExitGate(
            Transform parent,
            string label,
            Vector2 gameplay,
            NO328GroundSurfaceRaycaster ground)
        {
            GameObject gate = Child(parent, label);
            gate.transform.position = SideAssaultMapProjection.GameplayToWorld(
                gameplay.x, gameplay.y, ground, 0.04f);
            Material blue = Load<Material>(BlueBannerMaterial);
            CreateFactionPylon(gate.transform, label + " Left", new Vector3(-1.9f, 2.2f, 0f), blue);
            CreateFactionPylon(gate.transform, label + " Right", new Vector3(1.9f, 2.2f, 0f), blue);
            CreateWorldLabelAtWorld(gate.transform, label,
                gate.transform.position + Vector3.up * 5.2f,
                new Color(0.35f, 0.9f, 1f, 1f), 0.64f);
        }

        private static void CreateRoute(
            Transform parent,
            string name,
            Vector2[] points,
            Material material,
            float width,
            NO328GroundSurfaceRaycaster ground)
        {
            GameObject route = Child(parent, name);
            for (int index = 0; index < points.Length - 1; index++)
            {
                Vector3 start = SideAssaultMapProjection.GameplayToWorld(
                    points[index].x, points[index].y, ground, 0.12f);
                Vector3 end = SideAssaultMapProjection.GameplayToWorld(
                    points[index + 1].x, points[index + 1].y, ground, 0.12f);
                Vector3 delta = end - start;
                GameObject segment = GameObject.CreatePrimitive(PrimitiveType.Cube);
                segment.name = name + " Segment " + (index + 1).ToString("00");
                segment.transform.SetParent(route.transform, true);
                segment.transform.position = (start + end) * 0.5f;
                segment.transform.rotation = Quaternion.LookRotation(delta.normalized, Vector3.up);
                segment.transform.localScale = new Vector3(width, 0.08f, Mathf.Max(0.1f, delta.magnitude));
                UnityEngine.Object.DestroyImmediate(segment.GetComponent<Collider>());
                Renderer renderer = segment.GetComponent<Renderer>();
                renderer.sharedMaterial = material;
                renderer.shadowCastingMode = ShadowCastingMode.Off;
                renderer.receiveShadows = false;
            }
        }

        private static void CreateBoundRouteStages(
            Transform routeRoot,
            NO328GroundSurfaceRaycaster ground)
        {
            Transform main = routeRoot.Find("主路");
            Transform flank = routeRoot.Find("侧路");
            if (main == null || flank == null)
                throw new InvalidDataException("Canonical route roots were not created.");

            CreateStageAnchor(main, "出营", new Vector2(180f, 500f), ground);
            CreateStageAnchor(main, "前段", new Vector2(360f, 400f), ground);
            CreateStageAnchor(main, "中段", new Vector2(650f, 400f), ground);
            CreateStageAnchor(main, "炮塔前沿", new Vector2(835f, 430f), ground);
            CreateStageAnchor(main, "核心前沿", new Vector2(1055f, 530f), ground);

            CreateStageAnchor(flank, "出营", new Vector2(180f, 620f), ground);
            CreateStageAnchor(flank, "前段", new Vector2(360f, 720f), ground);
            CreateStageAnchor(flank, "中段", new Vector2(650f, 760f), ground);
            CreateStageAnchor(flank, "炮塔迂回点", new Vector2(965f, 650f), ground);
            CreateStageAnchor(flank, "核心前沿", new Vector2(1055f, 570f), ground);
        }

        private static void CreateStageAnchor(
            Transform parent,
            string name,
            Vector2 gameplay,
            NO328GroundSurfaceRaycaster ground)
        {
            GameObject anchor = Child(parent, name);
            anchor.transform.position = SideAssaultMapProjection.GameplayToWorld(
                gameplay.x, gameplay.y, ground, 0.14f);
        }

        private static void ValidateSceneBindings(Transform root, Transform battlefieldRoot)
        {
            string[] absoluteBindings =
            {
                "攻击方营地/主路出口",
                "攻击方营地/侧路出口",
                "防守方村落/主路防御炮塔",
                "防守方村落/核心"
            };
            foreach (string path in absoluteBindings)
            {
                if (root.Find(path) == null)
                    throw new InvalidDataException("Unresolved side-assault scene binding: "
                        + root.name + "/" + path);
            }

            string[] relativeStageBindings =
            {
                "路线/主路/出营", "路线/主路/前段", "路线/主路/中段",
                "路线/主路/炮塔前沿", "路线/主路/核心前沿",
                "路线/侧路/出营", "路线/侧路/前段", "路线/侧路/中段",
                "路线/侧路/炮塔迂回点", "路线/侧路/核心前沿"
            };
            foreach (string path in relativeStageBindings)
            {
                if (battlefieldRoot.Find(path) == null)
                    throw new InvalidDataException("Unresolved side-assault route binding: " + path);
            }
        }

        private static void CreateFactionPylon(
            Transform parent,
            string name,
            Vector3 localPosition,
            Material material)
        {
            GameObject pole = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            pole.name = name + " Pole";
            pole.transform.SetParent(parent, false);
            pole.transform.localPosition = localPosition;
            pole.transform.localScale = new Vector3(0.12f, 2.5f, 0.12f);
            UnityEngine.Object.DestroyImmediate(pole.GetComponent<Collider>());
            pole.GetComponent<Renderer>().sharedMaterial = healthBackMaterial;
            GameObject banner = GameObject.CreatePrimitive(PrimitiveType.Cube);
            banner.name = name;
            banner.transform.SetParent(pole.transform, false);
            banner.transform.localPosition = new Vector3(4.6f, 0.65f, 0f);
            banner.transform.localScale = new Vector3(8f, 0.42f, 2.6f);
            UnityEngine.Object.DestroyImmediate(banner.GetComponent<Collider>());
            banner.GetComponent<Renderer>().sharedMaterial = material;
        }

        private static Transform CreateHealthBar(Transform parent, Material fillMaterial, float height)
        {
            GameObject back = GameObject.CreatePrimitive(PrimitiveType.Cube);
            back.name = "Health Bar Back";
            back.transform.SetParent(parent, false);
            back.transform.localPosition = new Vector3(0f, height, 0f);
            back.transform.localScale = new Vector3(4.6f, 0.26f, 0.18f);
            UnityEngine.Object.DestroyImmediate(back.GetComponent<Collider>());
            back.GetComponent<Renderer>().sharedMaterial = healthBackMaterial;
            back.AddComponent<SideAssaultBillboard>();

            GameObject fill = GameObject.CreatePrimitive(PrimitiveType.Cube);
            fill.name = "Health Fill";
            fill.transform.SetParent(back.transform, false);
            fill.transform.localPosition = new Vector3(0f, 0f, -0.58f);
            fill.transform.localScale = new Vector3(0.94f, 0.64f, 0.5f);
            UnityEngine.Object.DestroyImmediate(fill.GetComponent<Collider>());
            fill.GetComponent<Renderer>().sharedMaterial = fillMaterial;
            return fill.transform;
        }

        private static TextMesh CreateWorldLabel(
            Transform parent,
            string text,
            Vector2 gameplay,
            NO328GroundSurfaceRaycaster ground,
            Color color,
            float characterSize)
        {
            Vector3 world = SideAssaultMapProjection.GameplayToWorld(gameplay.x, gameplay.y, ground, 0.3f);
            world.y += 2.2f;
            return CreateWorldLabelAtWorld(parent, text, world, color, characterSize);
        }

        private static TextMesh CreateWorldLabelAtWorld(
            Transform parent,
            string value,
            Vector3 world,
            Color color,
            float characterSize)
        {
            GameObject go = new GameObject("World Label - " + value, typeof(TextMesh), typeof(SideAssaultBillboard));
            go.transform.SetParent(parent, true);
            go.transform.position = world;
            TextMesh text = go.GetComponent<TextMesh>();
            text.text = value;
            text.anchor = TextAnchor.MiddleCenter;
            text.alignment = TextAlignment.Center;
            text.font = font;
            text.fontSize = 42;
            text.characterSize = characterSize * 0.075f;
            text.color = color;
            MeshRenderer renderer = text.GetComponent<MeshRenderer>();
            if (renderer != null) renderer.sharedMaterial = font.material;
            return text;
        }

        private static RectTransform Panel(Transform parent, string name, Color color)
        {
            GameObject go = new GameObject(name, typeof(RectTransform), typeof(Image));
            go.transform.SetParent(parent, false);
            go.GetComponent<Image>().color = color;
            return go.GetComponent<RectTransform>();
        }

        private static Text Label(
            Transform parent,
            string name,
            string value,
            int size,
            TextAnchor anchor,
            Rect rect)
        {
            GameObject go = new GameObject(name, typeof(RectTransform), typeof(Text));
            go.transform.SetParent(parent, false);
            RectTransform rt = go.GetComponent<RectTransform>();
            SetRect(rt, rect.x, rect.y, rect.width, rect.height);
            Text text = go.GetComponent<Text>();
            text.font = font;
            text.text = value;
            text.fontSize = size;
            text.alignment = anchor;
            text.color = Color.white;
            text.horizontalOverflow = HorizontalWrapMode.Wrap;
            text.verticalOverflow = VerticalWrapMode.Overflow;
            text.raycastTarget = false;
            return text;
        }

        private static Button Button(Transform parent, string name, Rect rect, out Text label)
        {
            GameObject go = new GameObject(name, typeof(RectTransform), typeof(Image), typeof(Button));
            go.transform.SetParent(parent, false);
            RectTransform rt = go.GetComponent<RectTransform>();
            SetRect(rt, rect.x, rect.y, rect.width, rect.height);
            Image image = go.GetComponent<Image>();
            image.color = new Color(0.075f, 0.15f, 0.22f, 0.98f);
            Button button = go.GetComponent<Button>();
            ColorBlock colors = button.colors;
            colors.normalColor = image.color;
            colors.highlightedColor = new Color(0.08f, 0.56f, 0.8f, 1f);
            colors.pressedColor = new Color(0.1f, 0.76f, 0.94f, 1f);
            colors.selectedColor = colors.highlightedColor;
            button.colors = colors;
            label = Label(go.transform, name + "_TEXT", name, 18, TextAnchor.MiddleCenter,
                new Rect(0f, 0f, rect.width, rect.height));
            return button;
        }

        private static void SetRect(RectTransform value, float x, float y, float width, float height)
        {
            value.anchorMin = Vector2.zero;
            value.anchorMax = Vector2.zero;
            value.pivot = Vector2.zero;
            value.anchoredPosition = new Vector2(x, y);
            value.sizeDelta = new Vector2(width, height);
        }

        private static GameObject Child(Transform parent, string name)
        {
            var value = new GameObject(name);
            value.transform.SetParent(parent, false);
            return value;
        }

        private static void LoadSharedAssets()
        {
            font = Load<Font>(FontPath);
            blueRoadMaterial = CreateMaterial("MAT_SIDE_ASSAULT_MAIN_ROAD", new Color(0.08f, 0.55f, 0.82f, 1f));
            flankRoadMaterial = CreateMaterial("MAT_SIDE_ASSAULT_FLANK_ROAD", new Color(0.88f, 0.48f, 0.08f, 1f));
            connectorMaterial = CreateMaterial("MAT_SIDE_ASSAULT_CROSS_CONNECTOR", new Color(0.42f, 0.75f, 0.18f, 1f));
            blueHealthMaterial = CreateMaterial("MAT_SIDE_ASSAULT_BLUE_HEALTH", new Color(0.1f, 0.72f, 1f, 1f));
            redHealthMaterial = CreateMaterial("MAT_SIDE_ASSAULT_RED_HEALTH", new Color(1f, 0.2f, 0.12f, 1f));
            healthBackMaterial = CreateMaterial("MAT_SIDE_ASSAULT_HEALTH_BACK", new Color(0.025f, 0.03f, 0.04f, 1f));
            groundPresentationMaterial = Load<Material>(ConvertedEnvironmentMaterial);
        }

        private static Material CreateMaterial(string name, Color color)
        {
            string path = MaterialRoot + "/" + name + ".mat";
            Material material = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (material != null)
            {
                if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", color);
                return material;
            }
            Shader shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (shader == null) throw new InvalidOperationException("URP Unlit shader is unavailable.");
            material = new Material(shader) { name = name, enableInstancing = true };
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", color);
            if (material.HasProperty("_Color")) material.SetColor("_Color", color);
            AssetDatabase.CreateAsset(material, path);
            return material;
        }

        private static string PackageSidecar(string output, string source)
        {
            string directory = Path.Combine(output, "GameplayBridge");
            Directory.CreateDirectory(directory);
            string destination = Path.Combine(directory, SideAssaultGameplayBridgeClient.PackagedSidecarFileName);
            File.Copy(source, destination, true);
            if (File.Exists(source + ".map")) File.Copy(source + ".map", destination + ".map", true);
            if (!string.Equals(Sha256(source), Sha256(destination), StringComparison.Ordinal))
                throw new InvalidDataException("Packaged side-assault sidecar differs from its source.");
            return destination;
        }

        private static string ValidateSidecar()
        {
            string source = Path.Combine(RepositoryRoot(),
                SidecarRelative.Replace('/', Path.DirectorySeparatorChar));
            if (!File.Exists(source))
                throw new FileNotFoundException("Build the side-assault sidecar before scene generation: ", source);
            string text = File.ReadAllText(source, Encoding.UTF8);
            string[] required =
            {
                ModeId, MapId, LayoutId, MapLayoutVersion, MapHash,
                ConfigId, ConfigVersion, RulesBuildId, BundleId
            };
            foreach (string literal in required)
                if (text.IndexOf(literal, StringComparison.Ordinal) < 0)
                    throw new InvalidDataException("Side-assault sidecar lacks identity literal: " + literal);
            return source;
        }

        private static string WriteLauncher(string output)
        {
            string evidence = Path.Combine(output, "Evidence");
            Directory.CreateDirectory(evidence);
            string path = Path.Combine(output, "Start_NO328_SIDE_ASSAULT_V1.cmd");
            File.WriteAllText(path,
                "@echo off\r\n"
                + "cd /d \"%~dp0\"\r\n"
                + "start \"NO328 Side Assault\" \"StrategyDefenseSideAssault.exe\""
                + " -screen-width 1280 -screen-height 720 -screen-fullscreen 0"
                + " -g45EvidenceDir \"%~dp0Evidence\"\r\n",
                new UTF8Encoding(false));
            return path;
        }

        private static void ValidateAssets()
        {
            string[] assets =
            {
                SourceProductionScene, FontPath,
                InfantryPrefab, SpearmanPrefab, ArcherPrefab, ShieldPrefab,
                BlueCampPrefab, RedCorePrefab, CannonTowerPrefab,
                ConvertedStructuresMaterial, ConvertedTowersMaterial,
                BlueBannerMaterial, RedBannerMaterial, ConvertedEnvironmentMaterial
            };
            foreach (string path in assets)
                if (AssetDatabase.LoadMainAssetAtPath(path) == null)
                    throw new FileNotFoundException("Required side-assault asset is missing: " + path);
        }

        private static T Load<T>(string path) where T : UnityEngine.Object
        {
            T value = AssetDatabase.LoadAssetAtPath<T>(path);
            if (value == null) throw new FileNotFoundException("Asset missing: " + path);
            return value;
        }

        private static void EnsureFolders()
        {
            Directory.CreateDirectory(AssetAbsolute(GeneratedRoot));
            Directory.CreateDirectory(AssetAbsolute(SceneRoot));
            Directory.CreateDirectory(AssetAbsolute(MaterialRoot));
            AssetDatabase.Refresh();
        }

        private static string ProjectRoot()
        {
            return Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
        }

        private static string RepositoryRoot()
        {
            return Path.GetFullPath(Path.Combine(ProjectRoot(), ".."));
        }

        private static string AssetAbsolute(string path)
        {
            return Path.Combine(ProjectRoot(), path.Replace('/', Path.DirectorySeparatorChar));
        }

        private static string Sha256(string path)
        {
            using (SHA256 sha = SHA256.Create())
            using (FileStream stream = File.OpenRead(path))
                return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", string.Empty)
                    .ToLowerInvariant();
        }
    }
}
