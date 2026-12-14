using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using StrategyDefense.G45;
using StrategyDefense.NO328;
using StrategyDefense.NO328OriginalRestore;
using StrategyDefense.SideAssault;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.SceneManagement;
using UnityEngine.UI;
using Debug = UnityEngine.Debug;

namespace StrategyDefense.NO328OriginalRoadLiveMarch.Editor
{
    /// <summary>
    /// Derives the isolated live-march Player from the frozen clean NO328 scene.
    /// It intentionally never invokes SideAssaultSceneBuilder and never creates
    /// terrain, road strips, ridges, buildings, obstacles or permanent route art.
    /// </summary>
    public static class NO328OriginalRoadLiveMarchBuilder
    {
        private const string TaskId = "NO328_ORIGINAL_ROAD_LIVE_MARCH_INTEGRATION";
        private const string SourceScene =
            "Assets/TARBO-TowerDefensePack/Demo/Tarbo Rush_River.unity";
        private const string ProtectedProductionScene =
            "Assets/StrategyDefense/NO328/Generated/Scenes/MAP01_FRONTIER_VILLAGE_NO328_PRODUCTION.unity";
        private const string CleanProductionScene =
            "Assets/StrategyDefense/NO328OriginalRestore/Generated/Scenes/NO328_PRODUCTION_CLEAN_RUNTIME.unity";
        private const string GeneratedRoot =
            "Assets/StrategyDefense/NO328OriginalRoadLiveMarch/Generated";
        private const string GeneratedScenes = GeneratedRoot + "/Scenes";
        private const string GeneratedMaterials = GeneratedRoot + "/Materials";
        private const string OutputScene =
            GeneratedScenes + "/NO328_ORIGINAL_ROAD_LIVE_MARCH.unity";
        private const string ContractAsset =
            "Assets/StreamingAssets/config/maps/NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json";
        private const string IdentityRelative =
            "dist-road-live-march-bridge/no328-original-road-live-march-identity.json";
        private const string SidecarRelative =
            "dist-road-live-march-bridge/no328-original-road-live-march-host.mjs";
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
        private const string EnvironmentRootName =
            "NO328 Rush River Environment - Preserved Source Copy";
        private const string BuildFolderName = "NO328OriginalRoadLiveMarch";
        private const int ExpectedEnvironmentRenderers = 519;
        private const string ExpectedSourceHash =
            "e0fff7115bb62098f032f05e61ab26918142e0833704c9d14427bb2c851c2039";
        private const string ExpectedProtectedProductionHash =
            "9ca0e26836d049ea34a0d30fef7e2147d84297c5d5274cb4c42b4d18e6a5026a";
        private const string ExpectedCleanHash =
            "ec12c964065556a9a4f53955352d1a12ba1e9e95bf84f51baeb93ae7fd4dabea";

        [Serializable]
        private sealed class SidecarIdentity
        {
            public int schemaVersion;
            public int protocolVersion;
            public int defaultPort;
            public int fixedStepMs;
            public string modeId;
            public string mapId;
            public string layoutId;
            public string mapLayoutVersion;
            public string contentHash;
            public string mapHash;
            public string contractId;
            public string contractVersion;
            public string contractHash;
            public string configId;
            public string configVersion;
            public string rulesBuildId;
            public string rulesBuildHash;
            public string bundleId;
            public string bundleFileName;
            public string bundleFileSha256;
            public string bundleHash;
        }

        [Serializable]
        private sealed class RouteContractIdentity
        {
            public int schemaVersion;
            public string contractId;
            public string contractVersion;
            public string contractHash;
            public string sourceScenePath;
            public string sourceSceneHash;
            public string protectedScenePath;
            public string protectedSceneHash;
        }

        [Serializable]
        private sealed class WindowsBuildManifest
        {
            public string task = TaskId;
            public string generatedAtUtc;
            public string engineVersion;
            public string sourceScene;
            public string sourceSceneSha256Before;
            public string sourceSceneSha256After;
            public bool sourceSceneUnchanged;
            public string protectedProductionScene;
            public string protectedProductionSceneSha256Before;
            public string protectedProductionSceneSha256After;
            public bool protectedProductionSceneUnchanged;
            public string cleanProductionScene;
            public string cleanProductionSceneSha256Before;
            public string cleanProductionSceneSha256After;
            public bool cleanProductionSceneUnchanged;
            public string generatedScene;
            public int environmentRendererCount;
            public int activeEnabledEnvironmentRendererCount;
            public bool environmentRendererParity519;
            public bool permanentRouteGeometryCreated;
            public string contractAssetPath;
            public string contractFileSha256;
            public string contractId;
            public string contractVersion;
            public string contractHash;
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
            public string executable;
            public string executableSha256;
            public string assemblyCSharp;
            public string assemblyCSharpSha256;
            public string globalGameManagers;
            public string globalGameManagersSha256;
            public string generatedSceneSha256;
            public string launcher;
            public string debugLauncher;
            public string sidecar;
            public string result;
            public double buildSeconds;
            public long buildBytes;
            public int buildFileCount;
            public int errors;
            public int warnings;
            public bool aiEnabled;
            public bool damageEnabled;
            public bool scoringEnabled;
            public bool resultEnabled;
            public string inputContract;
            public string notes;
        }

        private static Font font;

        [MenuItem("Strategy Defense/NO328/Build Original Road Live March Scene")]
        public static void BuildSceneFromMenu()
        {
            BuildScene();
        }

        [MenuItem("Strategy Defense/NO328/Build Original Road Live March Windows Player")]
        public static void BuildWindowsFromMenu()
        {
            BuildWindows();
        }

        // -executeMethod StrategyDefense.NO328OriginalRoadLiveMarch.Editor.NO328OriginalRoadLiveMarchBuilder.BuildWindowsBatch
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
                try
                {
                    string folder = Path.Combine(ProjectRoot(), "Builds", BuildFolderName);
                    Directory.CreateDirectory(folder);
                    File.WriteAllText(
                        Path.Combine(folder, "NO328_ORIGINAL_ROAD_LIVE_MARCH_BUILD_FAILURE.txt"),
                        exception + Environment.NewLine,
                        new UTF8Encoding(false));
                }
                catch
                {
                    // Preserve the original build exception.
                }
                EditorApplication.Exit(2);
            }
        }

        private static void BuildWindows()
        {
            SidecarIdentity identity = LoadSidecarIdentity(out string identityPath);
            string sidecar = ValidateSidecar(identity, identityPath);
            RouteContractIdentity contract = ValidateContract(identity, out string contractFileHash);
            IntegritySnapshot before = CaptureIntegrity();
            BuildScene(identity, contract, before);

            EditorBuildSettingsScene[] previousScenes = EditorBuildSettings.scenes;
            try
            {
                if (!EditorUserBuildSettings.SwitchActiveBuildTarget(
                        BuildTargetGroup.Standalone, BuildTarget.StandaloneWindows64))
                    throw new InvalidOperationException("Unable to switch to Windows x86_64.");

                string output = Path.Combine(ProjectRoot(), "Builds", BuildFolderName);
                Directory.CreateDirectory(output);
                string staleFailureMarker = Path.Combine(output,
                    "NO328_ORIGINAL_ROAD_LIVE_MARCH_BUILD_FAILURE.txt");
                if (File.Exists(staleFailureMarker)) File.Delete(staleFailureMarker);
                string executable = Path.Combine(output, "StrategyDefenseNO328OriginalRoadLiveMarch.exe");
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
                    throw new InvalidOperationException("Original-road live-march Windows build failed: "
                        + report.summary.result);

                string packagedSidecar = PackageSidecar(output, sidecar, identity);
                string launcher = WriteLauncher(output, false);
                string debugLauncher = WriteLauncher(output, true);
                string assemblyCSharp = Path.Combine(output,
                    "StrategyDefenseNO328OriginalRoadLiveMarch_Data", "Managed", "Assembly-CSharp.dll");
                string globalGameManagers = Path.Combine(output,
                    "StrategyDefenseNO328OriginalRoadLiveMarch_Data", "globalgamemanagers");
                RequireFile(executable, "Windows Player executable");
                RequireFile(assemblyCSharp, "Windows Player gameplay assembly");
                RequireFile(globalGameManagers, "Windows Player scene manifest");
                IntegritySnapshot after = CaptureIntegrity();
                RequireUnchanged(before, after);
                RendererParity parity = ReadGeneratedRendererParity();
                string[] buildFiles = Directory.GetFiles(output, "*", SearchOption.AllDirectories);
                var manifest = new WindowsBuildManifest
                {
                    generatedAtUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                    engineVersion = Application.unityVersion,
                    sourceScene = SourceScene,
                    sourceSceneSha256Before = before.source,
                    sourceSceneSha256After = after.source,
                    sourceSceneUnchanged = before.source == after.source,
                    protectedProductionScene = ProtectedProductionScene,
                    protectedProductionSceneSha256Before = before.protectedProduction,
                    protectedProductionSceneSha256After = after.protectedProduction,
                    protectedProductionSceneUnchanged = before.protectedProduction == after.protectedProduction,
                    cleanProductionScene = CleanProductionScene,
                    cleanProductionSceneSha256Before = before.clean,
                    cleanProductionSceneSha256After = after.clean,
                    cleanProductionSceneUnchanged = before.clean == after.clean,
                    generatedScene = OutputScene,
                    environmentRendererCount = parity.total,
                    activeEnabledEnvironmentRendererCount = parity.active,
                    environmentRendererParity519 = parity.total == ExpectedEnvironmentRenderers
                        && parity.active == ExpectedEnvironmentRenderers,
                    permanentRouteGeometryCreated = false,
                    contractAssetPath = ContractAsset,
                    contractFileSha256 = contractFileHash,
                    contractId = contract.contractId,
                    contractVersion = contract.contractVersion,
                    contractHash = contract.contractHash,
                    modeId = identity.modeId,
                    mapId = identity.mapId,
                    layoutId = identity.layoutId,
                    mapLayoutVersion = identity.mapLayoutVersion,
                    configId = identity.configId,
                    configVersion = identity.configVersion,
                    rulesBuildId = identity.rulesBuildId,
                    rulesBuildHash = identity.rulesBuildHash,
                    bundleId = identity.bundleId,
                    bundleHash = identity.bundleHash,
                    bundleFileSha256 = identity.bundleFileSha256,
                    executable = executable,
                    executableSha256 = Sha256(executable),
                    assemblyCSharp = assemblyCSharp,
                    assemblyCSharpSha256 = Sha256(assemblyCSharp),
                    globalGameManagers = globalGameManagers,
                    globalGameManagersSha256 = Sha256(globalGameManagers),
                    generatedSceneSha256 = Sha256(AssetAbsolute(OutputScene)),
                    launcher = launcher,
                    debugLauncher = debugLauncher,
                    sidecar = packagedSidecar,
                    result = report.summary.result.ToString(),
                    buildSeconds = timer.Elapsed.TotalSeconds,
                    buildBytes = buildFiles.Sum(path => new FileInfo(path).Length),
                    buildFileCount = buildFiles.Length,
                    errors = report.summary.totalErrors,
                    warnings = report.summary.totalWarnings,
                    aiEnabled = true,
                    damageEnabled = true,
                    scoringEnabled = false,
                    resultEnabled = true,
                    inputContract = "Chinese pointer UI -> HTTP command -> TypeScript Simulation -> immutable snapshot -> Unity presentation",
                    notes = "Derived only from the frozen clean scene. No environment, floor, road strip, ridge, obstacle or permanent route line is generated. Debug contract/trace lines require the explicit -roadLiveMarchDebug launcher."
                };
                WriteJson(Path.Combine(output, "NO328_ORIGINAL_ROAD_LIVE_MARCH_WINDOWS_BUILD.json"), manifest);
                if (File.Exists(staleFailureMarker)) File.Delete(staleFailureMarker);
                Debug.Log("[NO328_ORIGINAL_ROAD_LIVE_MARCH_WINDOWS_READY] " + executable);
            }
            finally
            {
                EditorBuildSettings.scenes = previousScenes;
            }
        }

        private static void BuildScene()
        {
            SidecarIdentity identity = LoadSidecarIdentity(out string identityPath);
            ValidateSidecar(identity, identityPath);
            RouteContractIdentity contract = ValidateContract(identity, out _);
            BuildScene(identity, contract, CaptureIntegrity());
        }

        private static void BuildScene(
            SidecarIdentity identity,
            RouteContractIdentity contract,
            IntegritySnapshot before)
        {
            EnsureFolders();
            font = Load<Font>(FontPath);
            if (AssetDatabase.LoadAssetAtPath<SceneAsset>(OutputScene) != null)
                AssetDatabase.DeleteAsset(OutputScene);
            if (!AssetDatabase.CopyAsset(CleanProductionScene, OutputScene))
                throw new IOException("Unable to copy frozen clean scene into live-march derivative.");
            AssetDatabase.ImportAsset(OutputScene, ImportAssetOptions.ForceSynchronousImport);

            Scene scene = EditorSceneManager.OpenScene(OutputScene, OpenSceneMode.Single);
            RemoveReviewOnlyRuntime(scene);
            Transform environment = FindEnvironment(scene);
            RequireEnvironmentParity(environment, "before live-march runtime binding");
            Camera camera = FindCleanReviewCamera(scene);
            ConfigureCamera(camera);

            var root = new GameObject("NO328 原道路真实行军运行时");
            var runtime = new GameObject("Gameplay Presentation Adapter");
            runtime.transform.SetParent(root.transform, false);

            var ground = runtime.AddComponent<NO328GroundSurfaceRaycaster>();
            ground.requiredGroundLayerName = "Ground";
            ground.requireExclusiveGroundLayer = true;
            if (!ground.ConfigureMaskFromRequiredLayer())
                throw new InvalidDataException("The frozen clean scene lacks the required Ground layer.");

            var presentation = runtime.AddComponent<SideAssaultPresentationController>();
            presentation.groundSurface = ground;
            presentation.infantryPrefab = Load<GameObject>(InfantryPrefab);
            presentation.spearmanPrefab = Load<GameObject>(SpearmanPrefab);
            presentation.archerPrefab = Load<GameObject>(ArcherPrefab);
            presentation.shieldPrefab = Load<GameObject>(ShieldPrefab);
            presentation.interpolationSpeed = 9f;
            presentation.blueCamp = BuildStructureAnchor(runtime.transform, environment,
                "TB_Barracks_Lvl3", "ATTACKER_CAMP", "我方营地", new Color(0.12f, 0.62f, 1f, 1f));
            presentation.cannonTower = BuildStructureAnchor(runtime.transform, environment,
                "TB_CanonTower_Lvl3", "TOWER_01", "防御塔", new Color(1f, 0.56f, 0.18f, 1f));
            presentation.redCore = BuildStructureAnchor(runtime.transform, environment,
                "TB_Barracks_Lvl4B", "CORE_01", "敌方核心", new Color(1f, 0.23f, 0.19f, 1f));

            var diagnostics = runtime.AddComponent<NO328OriginalRoadLiveMarchDiagnostics>();
            diagnostics.routeContractAsset = null;
            diagnostics.routeContractJson = File.ReadAllText(AssetAbsolute(ContractAsset), Encoding.UTF8);
            diagnostics.presentation = presentation;
            diagnostics.groundSurface = ground;
            diagnostics.debugOverlayEnabledAtStartup = false;

            var evidence = runtime.AddComponent<G45RuntimeEvidence>();
            evidence.videoFramesPerSecond = 8;
            evidence.videoJpegQuality = 72;
            evidence.forceWindowsEvidenceResolution = true;
            evidence.ConfigureOutputProfile(
                "NO328_ORIGINAL_ROAD_LIVE_MARCH_真实连续流程_01.avi",
                "NO328_ORIGINAL_ROAD_LIVE_MARCH_WINDOWS_RUNTIME_METRICS_01.json");

            NO328OriginalRoadLiveMarchHud hud = BuildHud(runtime.transform);
            var bridge = runtime.AddComponent<NO328OriginalRoadLiveMarchBridgeClient>();
            bridge.bridgeBaseUrl = "http://127.0.0.1:" + identity.defaultPort;
            bridge.autoLaunchWindowsSidecar = true;
            bridge.presentation = presentation;
            bridge.hud = hud;
            bridge.diagnostics = diagnostics;
            bridge.cameraController = camera.GetComponent<G45CameraController>();
            bridge.runtimeEvidence = evidence;
            bridge.expectedMapId = identity.mapId;
            bridge.expectedLayoutId = identity.layoutId;
            bridge.expectedMapLayoutVersion = identity.mapLayoutVersion;
            bridge.expectedMapHash = identity.mapHash;
            bridge.expectedConfigId = identity.configId;
            bridge.expectedConfigVersion = identity.configVersion;
            bridge.expectedRulesBuildId = identity.rulesBuildId;
            bridge.expectedRulesBuildHash = identity.rulesBuildHash;
            bridge.expectedBundleId = identity.bundleId;
            bridge.expectedBundleHash = identity.bundleHash;
            bridge.expectedBundleFileSha256 = identity.bundleFileSha256;

            var evidenceCapture = runtime.AddComponent<NO328OriginalRoadLiveMarchEvidenceCapture>();
            evidenceCapture.bridge = bridge;
            evidenceCapture.hud = hud;
            evidenceCapture.runtimeEvidence = evidence;

            Renderer[] renderers = environment.GetComponentsInChildren<Renderer>(true);
            var manifest = root.AddComponent<NO328OriginalRoadLiveMarchSceneManifest>();
            manifest.sourceScene = SourceScene;
            manifest.sourceSceneSha256 = before.source;
            manifest.protectedProductionScene = ProtectedProductionScene;
            manifest.protectedProductionSceneSha256 = before.protectedProduction;
            manifest.cleanProductionScene = CleanProductionScene;
            manifest.cleanProductionSceneSha256 = before.clean;
            manifest.generatedScene = OutputScene;
            manifest.environmentRendererCount = renderers.Length;
            manifest.activeEnabledEnvironmentRendererCount = CountActive(renderers);
            manifest.contractAssetPath = ContractAsset;
            manifest.contractId = contract.contractId;
            manifest.contractVersion = contract.contractVersion;
            manifest.contractHash = contract.contractHash;
            manifest.permanentRouteGeometryCreated = false;
            manifest.modeId = identity.modeId;
            manifest.mapId = identity.mapId;
            manifest.layoutId = identity.layoutId;
            manifest.mapLayoutVersion = identity.mapLayoutVersion;
            manifest.configId = identity.configId;
            manifest.configVersion = identity.configVersion;
            manifest.rulesBuildId = identity.rulesBuildId;
            manifest.rulesBuildHash = identity.rulesBuildHash;
            manifest.bundleId = identity.bundleId;
            manifest.bundleHash = identity.bundleHash;
            manifest.bundleFileSha256 = identity.bundleFileSha256;
            manifest.aiEnabled = true;
            manifest.damageEnabled = true;
            manifest.scoringEnabled = false;
            manifest.resultEnabled = true;

            RequireEnvironmentParity(environment, "after live-march runtime binding");
            EditorSceneManager.MarkSceneDirty(scene);
            if (!EditorSceneManager.SaveScene(scene, OutputScene))
                throw new IOException("Unable to save original-road live-march scene.");
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();

            IntegritySnapshot after = CaptureIntegrity();
            RequireUnchanged(before, after);
            Debug.Log("[NO328_ORIGINAL_ROAD_LIVE_MARCH_SCENE_READY] " + OutputScene);
        }

        private static NO328OriginalRoadLiveMarchHud BuildHud(Transform parent)
        {
            var eventSystem = new GameObject("原路行军 EventSystem",
                typeof(EventSystem), typeof(StandaloneInputModule));
            eventSystem.transform.SetParent(parent, false);
            var canvasObject = new GameObject("原路行军中文界面",
                typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster),
                typeof(NO328OriginalRoadLiveMarchHud));
            canvasObject.transform.SetParent(parent, false);
            Canvas canvas = canvasObject.GetComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            canvas.sortingOrder = 40;
            CanvasScaler scaler = canvasObject.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1280f, 720f);
            scaler.matchWidthOrHeight = 0.5f;
            NO328OriginalRoadLiveMarchHud hud = canvasObject.GetComponent<NO328OriginalRoadLiveMarchHud>();

            RectTransform top = Panel(canvasObject.transform, "顶部状态",
                new Color(0.018f, 0.065f, 0.11f, 0.90f));
            SetRect(top, 0f, 648f, 1280f, 72f);
            hud.titleText = Label(top, "标题", "No328 当前试玩版", 25, TextAnchor.MiddleLeft,
                new Rect(24f, 8f, 220f, 56f));
            hud.objectiveText = Label(top, "目标", "从基地出战，沿原道路突破守军并摧毁敌方核心", 18,
                TextAnchor.MiddleLeft, new Rect(245f, 8f, 535f, 56f));
            hud.phaseText = Label(top, "阶段", "正在连接战斗", 19, TextAnchor.MiddleCenter,
                new Rect(785f, 8f, 155f, 56f));
            hud.clockText = Label(top, "计时", "00:00", 30, TextAnchor.MiddleCenter,
                new Rect(940f, 8f, 130f, 56f));
            hud.selectionText = Label(top, "选择状态", "兵种：未选择　路线：未选择", 17,
                TextAnchor.MiddleRight, new Rect(1070f, 8f, 190f, 56f));

            RectTransform bottom = Panel(canvasObject.transform, "底部出战控制",
                new Color(0.018f, 0.065f, 0.11f, 0.93f));
            SetRect(bottom, 0f, 0f, 1280f, 145f);
            Label(bottom, "兵种标题", "兵种", 17, TextAnchor.MiddleLeft,
                new Rect(20f, 108f, 80f, 28f));
            hud.infantryButton = Button(bottom, "步兵按钮", new Rect(20f, 18f, 92f, 82f), "步兵");
            hud.spearmanButton = Button(bottom, "长枪兵按钮", new Rect(120f, 18f, 92f, 82f), "长枪兵");
            hud.archerButton = Button(bottom, "弓兵按钮", new Rect(220f, 18f, 92f, 82f), "弓兵");
            hud.shieldButton = Button(bottom, "盾兵按钮", new Rect(320f, 18f, 92f, 82f), "盾兵");
            Label(bottom, "路线标题", "行军路线", 17, TextAnchor.MiddleLeft,
                new Rect(455f, 108f, 110f, 28f));
            hud.mainRouteButton = Button(bottom, "主路按钮", new Rect(455f, 62f, 110f, 40f), "主路");
            hud.flankRouteButton = Button(bottom, "侧路按钮", new Rect(575f, 62f, 110f, 40f), "侧路");
            hud.sortieButton = Button(bottom, "出战按钮", new Rect(455f, 10f, 150f, 44f), "出战");
            hud.rallyButton = Button(bottom, "集结按钮", new Rect(615f, 10f, 110f, 44f), "集结");
            hud.restartButton = Button(bottom, "重新开始按钮", new Rect(1090f, 50f, 160f, 50f), "重新开始");
            hud.messageText = Label(canvasObject.transform, "反馈", string.Empty, 18,
                TextAnchor.MiddleCenter, new Rect(700f, 151f, 520f, 38f));
            hud.messageText.color = new Color(1f, 0.90f, 0.48f, 1f);
            RectTransform result = Panel(canvasObject.transform, "本场结果",
                new Color(0.018f, 0.065f, 0.11f, 0.95f));
            SetRect(result, 420f, 250f, 440f, 170f);
            hud.resultPanel = result.gameObject;
            hud.resultText = Label(result, "结果文字", string.Empty, 30, TextAnchor.MiddleCenter,
                new Rect(20f, 15f, 400f, 140f));
            result.gameObject.SetActive(false);
            return hud;
        }

        private static SideAssaultStructureAnchor BuildStructureAnchor(
            Transform runtimeRoot,
            Transform environment,
            string sourceObjectName,
            string structureId,
            string chineseLabel,
            Color color)
        {
            Transform source = environment.GetComponentsInChildren<Transform>(true)
                .FirstOrDefault(value => string.Equals(value.name, sourceObjectName, StringComparison.Ordinal));
            if (source == null)
                throw new InvalidDataException("Required original NO328 structure is missing: " + sourceObjectName);

            var root = new GameObject("玩法建筑反馈_" + structureId,
                typeof(SideAssaultStructureAnchor));
            root.transform.SetParent(runtimeRoot, false);
            root.transform.position = source.position + Vector3.up * 10.5f;
            SideAssaultStructureAnchor anchor = root.GetComponent<SideAssaultStructureAnchor>();
            anchor.structureId = structureId;

            var background = GameObject.CreatePrimitive(PrimitiveType.Cube);
            background.name = "生命条背景";
            background.transform.SetParent(root.transform, false);
            background.transform.localPosition = new Vector3(0f, 1.45f, 0f);
            background.transform.localScale = new Vector3(8.4f, 0.55f, 0.28f);
            UnityEngine.Object.DestroyImmediate(background.GetComponent<Collider>());
            background.GetComponent<Renderer>().sharedMaterial = RuntimeColorMaterial(
                "MAT_" + structureId + "_HP_BG", new Color(0.025f, 0.035f, 0.045f, 0.95f));

            var fill = GameObject.CreatePrimitive(PrimitiveType.Cube);
            fill.name = "生命条";
            fill.transform.SetParent(root.transform, false);
            fill.transform.localPosition = new Vector3(0f, 1.45f, -0.18f);
            fill.transform.localScale = new Vector3(8f, 0.34f, 0.22f);
            UnityEngine.Object.DestroyImmediate(fill.GetComponent<Collider>());
            fill.GetComponent<Renderer>().sharedMaterial = RuntimeColorMaterial(
                "MAT_" + structureId + "_HP", color);
            anchor.healthFill = fill.transform;

            var labelObject = new GameObject("中文状态", typeof(TextMesh));
            labelObject.transform.SetParent(root.transform, false);
            labelObject.transform.localPosition = new Vector3(0f, 2.25f, 0f);
            labelObject.transform.localRotation = Quaternion.Euler(76f, 0f, 0f);
            TextMesh label = labelObject.GetComponent<TextMesh>();
            label.font = font;
            label.GetComponent<MeshRenderer>().sharedMaterial = font.material;
            label.text = chineseLabel;
            label.fontSize = 42;
            label.characterSize = 0.12f;
            label.anchor = TextAnchor.MiddleCenter;
            label.alignment = TextAlignment.Center;
            label.color = Color.white;
            anchor.statusLabel = label;
            return anchor;
        }

        private static Material RuntimeColorMaterial(string name, Color color)
        {
            Shader shader = Shader.Find("Universal Render Pipeline/Unlit")
                            ?? Shader.Find("Unlit/Color")
                            ?? Shader.Find("Standard");
            if (shader == null) throw new InvalidDataException("No runtime color shader is available.");
            string path = GeneratedMaterials + "/" + name + ".mat";
            Material material = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (material == null)
            {
                material = new Material(shader) { name = name };
                AssetDatabase.CreateAsset(material, path);
            }
            else material.shader = shader;
            material.color = color;
            material.SetColor("_BaseColor", color);
            EditorUtility.SetDirty(material);
            return material;
        }

        private static void ConfigureCamera(Camera camera)
        {
            camera.gameObject.tag = "MainCamera";
            camera.enabled = true;
            camera.orthographic = true;
            camera.rect = new Rect(0f, 0f, 1f, 1f);
            G45CameraController controller = camera.GetComponent<G45CameraController>();
            if (controller == null) controller = camera.gameObject.AddComponent<G45CameraController>();
            Vector3 home = Vector3.zero;
            var groundPlane = new Plane(Vector3.up, Vector3.zero);
            var ray = new Ray(camera.transform.position, camera.transform.forward);
            if (groundPlane.Raycast(ray, out float distance)) home = ray.GetPoint(distance);
            controller.controlledCamera = camera;
            controller.homeTarget = home;
            controller.battleOrthographicSize = 34f;
            controller.overviewOrthographicSize = 79.41008f;
            controller.minOrthographicSize = 22f;
            controller.maxOrthographicSize = 82f;
            controller.xLimits = new Vector2(-82f, 36f);
            controller.zLimits = new Vector2(-82f, 29f);
            controller.dragWorldPerPixel = 0.05f;
            controller.zoomSpeed = 3f;
        }

        private static void RemoveReviewOnlyRuntime(Scene scene)
        {
            foreach (NO328OriginalEnvironmentReviewCapture capture in
                     Resources.FindObjectsOfTypeAll<NO328OriginalEnvironmentReviewCapture>())
                if (capture != null && capture.gameObject.scene == scene)
                    UnityEngine.Object.DestroyImmediate(capture.gameObject);
            foreach (NO328RoadCorridorReviewCapture capture in
                     Resources.FindObjectsOfTypeAll<NO328RoadCorridorReviewCapture>())
                if (capture != null && capture.gameObject.scene == scene)
                    UnityEngine.Object.DestroyImmediate(capture.gameObject);
        }

        private static Camera FindCleanReviewCamera(Scene scene)
        {
            Camera[] cameras = scene.GetRootGameObjects()
                .SelectMany(root => root.GetComponentsInChildren<Camera>(true))
                .Where(value => value.gameObject.activeInHierarchy)
                .ToArray();
            Camera camera = cameras.FirstOrDefault(value =>
                                value.name.IndexOf("干净生产副本审阅镜头", StringComparison.Ordinal) >= 0)
                            ?? cameras.FirstOrDefault(value => value.CompareTag("MainCamera"))
                            ?? cameras.FirstOrDefault();
            if (camera == null) throw new InvalidDataException("Frozen clean review camera is missing.");
            foreach (Camera other in cameras)
                if (other != camera) other.enabled = false;
            foreach (AudioListener listener in scene.GetRootGameObjects()
                         .SelectMany(root => root.GetComponentsInChildren<AudioListener>(true)))
                listener.enabled = listener.gameObject == camera.gameObject;
            if (camera.GetComponent<AudioListener>() == null)
                camera.gameObject.AddComponent<AudioListener>();
            return camera;
        }

        private static Transform FindEnvironment(Scene scene)
        {
            Transform value = scene.GetRootGameObjects()
                .SelectMany(root => root.GetComponentsInChildren<Transform>(true))
                .FirstOrDefault(item => string.Equals(item.name, EnvironmentRootName, StringComparison.Ordinal));
            if (value == null) throw new InvalidDataException("Preserved NO328 environment root is missing.");
            return value;
        }

        private static void RequireEnvironmentParity(Transform environment, string stage)
        {
            Renderer[] renderers = environment.GetComponentsInChildren<Renderer>(true);
            int active = CountActive(renderers);
            if (renderers.Length != ExpectedEnvironmentRenderers || active != ExpectedEnvironmentRenderers)
                throw new InvalidDataException(stage + " must preserve 519/519 environment renderers; total="
                    + renderers.Length + " active=" + active);
        }

        private static int CountActive(Renderer[] renderers)
        {
            return renderers.Count(value => value != null && value.enabled
                && value.gameObject.activeInHierarchy);
        }

        private static SidecarIdentity LoadSidecarIdentity(out string path)
        {
            path = Path.Combine(RepositoryRoot(), IdentityRelative.Replace('/', Path.DirectorySeparatorChar));
            RequireFile(path, "road live-march sidecar identity manifest");
            SidecarIdentity value = JsonUtility.FromJson<SidecarIdentity>(File.ReadAllText(path, Encoding.UTF8));
            if (value == null || value.schemaVersion != 1 || value.protocolVersion != 1)
                throw new InvalidDataException("Unsupported road live-march identity manifest.");
            if (value.defaultPort != NO328OriginalRoadLiveMarchBridgeClient.DefaultPort
                || value.fixedStepMs != 50
                || !string.Equals(value.modeId, NO328OriginalRoadLiveMarchBridgeClient.ExpectedMode,
                    StringComparison.Ordinal))
                throw new InvalidDataException("Road live-march identity port, fixed step or mode is not frozen.");
            string[] required =
            {
                value.mapId, value.layoutId, value.mapLayoutVersion, value.mapHash,
                value.configId, value.configVersion, value.rulesBuildId, value.rulesBuildHash,
                value.bundleId, value.bundleFileName, value.bundleFileSha256, value.bundleHash,
                value.contractId, value.contractVersion, value.contractHash
            };
            if (required.Any(string.IsNullOrWhiteSpace))
                throw new InvalidDataException("Road live-march identity manifest has empty frozen fields.");
            if (!string.Equals(value.bundleFileName,
                    NO328OriginalRoadLiveMarchBridgeClient.PackagedSidecarFileName,
                    StringComparison.Ordinal))
                throw new InvalidDataException("Identity bundle filename does not match the Windows client.");
            return value;
        }

        private static string ValidateSidecar(SidecarIdentity identity, string identityPath)
        {
            string path = Path.Combine(RepositoryRoot(), SidecarRelative.Replace('/', Path.DirectorySeparatorChar));
            RequireFile(path, "road live-march sidecar bundle");
            string hash = Sha256(path);
            if (!string.Equals(hash, identity.bundleFileSha256, StringComparison.OrdinalIgnoreCase)
                || !string.Equals("sha256:" + hash, identity.bundleHash, StringComparison.Ordinal))
                throw new InvalidDataException("Road live-march sidecar does not match its identity manifest: "
                    + identityPath);
            string text = File.ReadAllText(path, Encoding.UTF8);
            string[] literals =
            {
                identity.modeId, identity.mapId, identity.layoutId, identity.mapLayoutVersion,
                identity.mapHash, identity.configId, identity.configVersion,
                identity.rulesBuildId, identity.bundleId
            };
            foreach (string literal in literals)
                if (text.IndexOf(literal, StringComparison.Ordinal) < 0)
                    throw new InvalidDataException("Sidecar lacks frozen identity literal: " + literal);
            return path;
        }

        private static RouteContractIdentity ValidateContract(
            SidecarIdentity identity,
            out string fileHash)
        {
            string asset = AssetAbsolute(ContractAsset);
            string workspace = Path.Combine(RepositoryRoot(),
                "config", "maps", "NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json");
            RequireFile(asset, "StreamingAssets road contract");
            RequireFile(workspace, "workspace road contract");
            fileHash = Sha256(asset);
            if (!string.Equals(fileHash, Sha256(workspace), StringComparison.Ordinal))
                throw new InvalidDataException("StreamingAssets route contract differs from workspace authority.");
            RouteContractIdentity contract = JsonUtility.FromJson<RouteContractIdentity>(
                File.ReadAllText(asset, Encoding.UTF8));
            if (contract == null
                || !string.Equals(contract.contractId, identity.contractId, StringComparison.Ordinal)
                || !string.Equals(contract.contractVersion, identity.contractVersion, StringComparison.Ordinal)
                || !string.Equals(contract.contractHash, identity.contractHash, StringComparison.Ordinal)
                || !string.Equals(identity.mapHash, identity.contractHash, StringComparison.Ordinal))
                throw new InvalidDataException("Route contract identity differs from the Gameplay sidecar.");
            if (!string.Equals(contract.sourceSceneHash, "sha256:" + ExpectedSourceHash,
                    StringComparison.Ordinal)
                || !string.Equals(contract.protectedSceneHash, "sha256:" + ExpectedCleanHash,
                    StringComparison.Ordinal))
                throw new InvalidDataException("Route contract does not protect the frozen source/clean scenes.");
            return contract;
        }

        private sealed class IntegritySnapshot
        {
            public string source;
            public string protectedProduction;
            public string clean;
        }

        private sealed class RendererParity
        {
            public int total;
            public int active;
        }

        private static IntegritySnapshot CaptureIntegrity()
        {
            var value = new IntegritySnapshot
            {
                source = Sha256(AssetAbsolute(SourceScene)),
                protectedProduction = Sha256(AssetAbsolute(ProtectedProductionScene)),
                clean = Sha256(AssetAbsolute(CleanProductionScene))
            };
            if (!string.Equals(value.source, ExpectedSourceHash, StringComparison.Ordinal)
                || !string.Equals(value.protectedProduction, ExpectedProtectedProductionHash,
                    StringComparison.Ordinal)
                || !string.Equals(value.clean, ExpectedCleanHash, StringComparison.Ordinal))
                throw new InvalidDataException("A protected NO328 scene no longer matches its frozen hash.");
            return value;
        }

        private static void RequireUnchanged(IntegritySnapshot before, IntegritySnapshot after)
        {
            if (before.source != after.source || before.protectedProduction != after.protectedProduction
                || before.clean != after.clean)
                throw new InvalidDataException("A protected NO328 source/production/clean scene changed.");
        }

        private static RendererParity ReadGeneratedRendererParity()
        {
            Scene scene = EditorSceneManager.OpenScene(OutputScene, OpenSceneMode.Single);
            Renderer[] renderers = FindEnvironment(scene).GetComponentsInChildren<Renderer>(true);
            var value = new RendererParity { total = renderers.Length, active = CountActive(renderers) };
            if (value.total != ExpectedEnvironmentRenderers || value.active != ExpectedEnvironmentRenderers)
                throw new InvalidDataException("Built derivative lost 519/519 environment renderer parity.");
            return value;
        }

        private static string PackageSidecar(
            string output,
            string source,
            SidecarIdentity identity)
        {
            string directory = Path.Combine(output, "GameplayBridge");
            Directory.CreateDirectory(directory);
            string destination = Path.Combine(directory,
                NO328OriginalRoadLiveMarchBridgeClient.PackagedSidecarFileName);
            File.Copy(source, destination, true);
            if (File.Exists(source + ".map")) File.Copy(source + ".map", destination + ".map", true);
            if (!string.Equals(Sha256(destination), identity.bundleFileSha256,
                    StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Packaged road live-march sidecar hash mismatch.");
            return destination;
        }

        private static string WriteLauncher(string output, bool debug)
        {
            Directory.CreateDirectory(Path.Combine(output, "Evidence"));
            string name = debug
                ? "Start_NO328_ORIGINAL_ROAD_LIVE_MARCH_DEBUG.cmd"
                : "Start_NO328_ORIGINAL_ROAD_LIVE_MARCH.cmd";
            string path = Path.Combine(output, name);
            string debugArgument = debug ? " -roadLiveMarchDebug" : string.Empty;
            string contents =
                "@echo off\r\n"
                + "setlocal\r\n"
                + "cd /d \"%~dp0\"\r\n"
                + "if not exist \"%~dp0Evidence\" mkdir \"%~dp0Evidence\"\r\n"
                + "start \"NO328 Original Road Live March\" \"StrategyDefenseNO328OriginalRoadLiveMarch.exe\""
                + " -screen-width 1280 -screen-height 720 -screen-fullscreen 0"
                + " -roadLiveMarchEvidenceDir \"%~dp0Evidence\""
                + " -g45EvidenceDir \"%~dp0Evidence\"" + debugArgument + "\r\n"
                + "endlocal\r\n";
            File.WriteAllText(path, contents, new UTF8Encoding(false));
            return path;
        }

        private static RectTransform Panel(Transform parent, string name, Color color)
        {
            var value = new GameObject(name, typeof(RectTransform), typeof(Image));
            value.transform.SetParent(parent, false);
            value.GetComponent<Image>().color = color;
            return value.GetComponent<RectTransform>();
        }

        private static Text Label(
            Transform parent,
            string name,
            string value,
            int size,
            TextAnchor anchor,
            Rect rect)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Text));
            go.transform.SetParent(parent, false);
            SetRect(go.GetComponent<RectTransform>(), rect.x, rect.y, rect.width, rect.height);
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

        private static Button Button(
            Transform parent,
            string name,
            Rect rect,
            string text)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Image), typeof(Button));
            go.transform.SetParent(parent, false);
            SetRect(go.GetComponent<RectTransform>(), rect.x, rect.y, rect.width, rect.height);
            Image image = go.GetComponent<Image>();
            image.color = new Color(0.075f, 0.15f, 0.22f, 0.98f);
            Button button = go.GetComponent<Button>();
            ColorBlock colors = button.colors;
            colors.normalColor = image.color;
            colors.highlightedColor = new Color(0.08f, 0.56f, 0.80f, 1f);
            colors.pressedColor = new Color(0.10f, 0.76f, 0.94f, 1f);
            colors.selectedColor = colors.highlightedColor;
            button.colors = colors;
            Label(go.transform, name + "文字", text, 18, TextAnchor.MiddleCenter,
                new Rect(0f, 0f, rect.width, rect.height));
            return button;
        }

        private static void SetRect(
            RectTransform value,
            float x,
            float y,
            float width,
            float height)
        {
            value.anchorMin = Vector2.zero;
            value.anchorMax = Vector2.zero;
            value.pivot = Vector2.zero;
            value.anchoredPosition = new Vector2(x, y);
            value.sizeDelta = new Vector2(width, height);
        }

        private static T Load<T>(string path) where T : UnityEngine.Object
        {
            T value = AssetDatabase.LoadAssetAtPath<T>(path);
            if (value == null) throw new FileNotFoundException("Required asset is missing: " + path);
            return value;
        }

        private static void EnsureFolders()
        {
            Directory.CreateDirectory(AssetAbsolute(GeneratedRoot));
            Directory.CreateDirectory(AssetAbsolute(GeneratedScenes));
            Directory.CreateDirectory(AssetAbsolute(GeneratedMaterials));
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
            if (!path.StartsWith("Assets/", StringComparison.Ordinal))
                throw new ArgumentException("Expected Assets-relative path.", nameof(path));
            return Path.Combine(ProjectRoot(), path.Replace('/', Path.DirectorySeparatorChar));
        }

        private static void RequireFile(string path, string label)
        {
            if (!File.Exists(path)) throw new FileNotFoundException(label + " is missing.", path);
        }

        private static string Sha256(string path)
        {
            RequireFile(path, "hash input");
            using (SHA256 sha = SHA256.Create())
            using (FileStream stream = File.OpenRead(path))
                return string.Concat(sha.ComputeHash(stream).Select(value => value.ToString("x2")));
        }

        private static void WriteJson<T>(string path, T value)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)
                                      ?? throw new InvalidOperationException("Output directory is missing."));
            File.WriteAllText(path, JsonUtility.ToJson(value, true) + "\n", new UTF8Encoding(false));
        }
    }
}
