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
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;
using UnityEngine.UI;
using Debug = UnityEngine.Debug;

namespace StrategyDefense.Breakthrough.Editor
{
    /// <summary>
    /// Creates an independent breakthrough-mode scene from the already adapted
    /// NO328 production scene. The source TARBO scene and existing NO328/G45
    /// scenes are never saved or renamed.
    /// </summary>
    public static class BreakthroughPrototypeSceneBuilder
    {
        public const string SourceProductionScene =
            "Assets/StrategyDefense/NO328/Generated/Scenes/MAP01_FRONTIER_VILLAGE_NO328_PRODUCTION.unity";
        public const string OriginalTarboScene =
            "Assets/TARBO-TowerDefensePack/Demo/Tarbo Rush_River.unity";
        public const string OutputScene =
            "Assets/StrategyDefense/Breakthrough/Generated/Scenes/NO328_CORE_VISIBLE_STATION_LIVENESS_FIX_V1.unity";

        private const string GeneratedRoot = "Assets/StrategyDefense/Breakthrough/Generated";
        private const string SceneRoot = GeneratedRoot + "/Scenes";
        private const string MaterialRoot = GeneratedRoot + "/Materials";
        private const string EvidenceFolder = "Evidence/CoreVisibleStationLivenessFixSceneBuildR5";
        private const string CanonicalRelative = "config/maps/NO328_CORE_VISIBLE_STATION_LIVENESS_FIX_V1.json";
        private const string StreamingAsset =
            "Assets/StreamingAssets/config/maps/NO328_CORE_VISIBLE_STATION_LIVENESS_FIX_V1.json";
        private const string BaseNavigationAsset =
            "Assets/StreamingAssets/config/maps/MAP01_FRONTIER_VILLAGE_NO328_RUSH_RIVER_V1.json";
        private const string FontPath =
            "Assets/StrategyDefense/G45/ThirdParty/NotoSansSC/NotoSansCJKsc-Regular.otf";
        private const string AnnulusPath =
            "Assets/StrategyDefense/NO328/Generated/Meshes/MESH_NO328_Annulus.asset";
        private const string InfantryPrefab =
            "Assets/StrategyDefense/V1Characters/Generated/Prefabs/CHAR_Infantry_V1.prefab";
        private const string SpearmanPrefab =
            "Assets/StrategyDefense/V1Characters/Generated/Prefabs/CHAR_Spearman_V1.prefab";
        private const string ArcherPrefab =
            "Assets/StrategyDefense/V1Characters/Generated/Prefabs/CHAR_Archer_V1.prefab";
        private const string ShieldPrefab =
            "Assets/StrategyDefense/V1Characters/Generated/Prefabs/CHAR_Shield_V1.prefab";
        private const string CoreCommandBuildingPrefab =
            "Assets/TARBO-TowerDefensePack/Prefabs/Towers/TB_Barracks_Lvl3.prefab";
        // The source prefab still references the built-in Standard shader. The
        // copied NO328 production scene is URP and already owns this audited,
        // texture-preserving conversion of Towers_Violet. A prefab can have
        // valid meshes/Bounds yet contribute no pixels in the standalone URP
        // Player when the original material is kept, which is exactly what the
        // R3 runtime evidence exposed.
        private const string CoreCommandBuildingUrpMaterial =
            "Assets/StrategyDefense/NO328/Generated/Materials/MAT_NO328_Converted_Towers_Violet.mat";
        // A 0.94 presentation scale maps the prefab's audited 8.440 x 8.456
        // renderer footprint to 7.934 x 7.949 world units. This is a small,
        // uniform fit inside the existing 8 x 8 CORE_01 gameplay footprint;
        // gameplay position, collision topology and HP remain authoritative in TS.
        private const float CoreCommandBuildingScale = 0.94f;
        private const float CoreCommandBuildingGroundClearance = 0.04f;
        private const string RulesConfigId = "NO328_BREAKTHROUGH_DEV_TEST_CONFIG_B0";
        private const string RulesConfigVersion = "0.1.0";
        private const string RulesBuildId =
            "NO328_BREAKTHROUGH_RULES_BUILD_2026_09_28_R5_FRONTAGE_CAPACITY_FIX";
        private const string RulesBuildHash =
            "sha256:c04b890e6929f5ac65e5fdcbb40b5f0e6dda64cea40407db1f24197f0f1cf4db";
        private const string BundleId = "no328-breakthrough-gameplay-host";
        private const string SidecarRelative =
            "dist-breakthrough-bridge/no328-breakthrough-gameplay-host.mjs";

        private static Font font;
        private static Mesh annulus;
        private static Material deployMaterial;
        private static Material deployFillMaterial;
        private static Material deployBlockedMaterial;
        private static Material towerMaterial;
        private static Material coreMaterial;
        private static Material annotationMainMaterial;
        private static Material annotationFlankMaterial;
        private static Material annotationNeutralMaterial;
        private static Material annotationBoundaryMaterial;
        private static Material annotationLosMaterial;
        private static Material annotationCameraMaterial;
        private static Material annotationDefenderMaterial;

        [Serializable]
        private sealed class BuildEvidence
        {
            public string task = "V1_NO328_CORE_VISIBLE_AND_STATION_LIVENESS_FIX";
            public string generatedAtUtc;
            public string engineVersion;
            public string sourceProductionScene;
            public string outputScene;
            public string originalTarboScene;
            public string originalTarboSha256Before;
            public string originalTarboSha256After;
            public bool originalTarboUnchanged;
            public string sourceProductionSha256Before;
            public string sourceProductionSha256After;
            public bool sourceProductionUnchanged;
            public string canonicalPath;
            public string canonicalContentHash;
            public string canonicalFileSha256;
            public string streamingMirrorFileSha256;
            public bool canonicalMirrorByteIdentical;
            public bool scenePathsResolved;
            public bool markerRoundTripPassed;
            public int markerCount;
            public int groundMeshColliderCount;
            public string annotationImage;
            public string annotationCaptureManifest;
            public string annotationCaptureStatus;
            public string annotationRuntimeFlag;
            public string markerExport;
            public string pointerCalibration;
            public bool playableBoundaryAnnotated;
            public bool defaultBattleCameraCoverageAnnotated;
            public int lineOfSightBlockerCountAnnotated;
            public string towerRangeAuthority;
            public string[] defenderInitialPositions;
            public string[] resolvedSourceObjects;
            public string coreVisualPrefab;
            public string coreVisualNativeRendererBounds;
            public string coreVisualRuntimeMaterial;
            public float coreVisualUniformScale;
            public float coreVisualGroundClearance;
            public string coreVisualFinalFootprint;
            public bool legacyCorePlatformRendererHidden;
            public string knownLayoutConstraint;
            public string result;
        }

        [Serializable]
        private sealed class MarkerRecord
        {
            public string kind;
            public string id;
            public int sequence;
            public float gameplayX;
            public float gameplayY;
            public float gameplayRadius;
            public float worldX;
            public float worldY;
            public float worldZ;
            public string sourceHierarchyPath;
        }

        [Serializable]
        private sealed class MarkerExport
        {
            public string modeId;
            public string mapId;
            public string layoutId;
            public string mapLayoutVersion;
            public string contentHash;
            public MarkerRecord[] markers;
        }

        [Serializable]
        private sealed class PointerPoint
        {
            public string id;
            public float screenX;
            public float screenYBottomOrigin;
            public float clientX;
            public float clientYTopOrigin;
            public bool insideViewport;
            public bool clearOfInteractiveHud;
        }

        [Serializable]
        private sealed class UiRectRecord
        {
            public string id;
            public float clientLeft;
            public float clientTop;
            public float width;
            public float height;
            public float centerX;
            public float centerY;
        }

        [Serializable]
        private sealed class PointerCalibration
        {
            public string resolution = "1280x720";
            public string note = "World points use the generated default battle camera. UI coordinates use top-left client origin; clearOfInteractiveHud excludes top/bottom blocking bars. All non-interactive Text has raycastTarget=false.";
            public PointerPoint[] worldPoints;
            public UiRectRecord[] uiRects;
        }

        [Serializable]
        private sealed class WindowsBuildEvidence
        {
            public string task = "V1_NO328_CORE_VISIBLE_AND_STATION_LIVENESS_FIX";
            public string generatedAtUtc;
            public string engineVersion;
            public string scene;
            public string executable;
            public string result;
            public double buildSeconds;
            public long outputBytes;
            public int outputFileCount;
            public int errors;
            public int warnings;
            public bool bridgeBundled;
            public string bridgeBundle;
            public string bridgeSourceSha256;
            public string bridgeBundleSha256;
            public bool bridgeFreshnessValidated;
            public string configId;
            public string configVersion;
            public string rulesBuildId;
            public string rulesBuildHash;
            public string bundleId;
            public string bundleHash;
            public string launcher;
            public string canonicalContentHash;
        }

        [Serializable]
        private sealed class SourceMapDocument
        {
            public string[] sources = Array.Empty<string>();
        }

        private sealed class SidecarBundleInfo
        {
            public string sourcePath;
            public string sourceMapPath;
            public string fileSha256;
            public string bundleHash;
            public bool freshnessValidated;
        }

        [MenuItem("Strategy Defense/Breakthrough/Build NO328 Breakthrough Scene")]
        public static void BuildFromMenu()
        {
            BuildScene();
        }

        public static void BuildBatch()
        {
            try
            {
                // Tuanjie 1.10.3 URP can native-crash when Camera.Render() is
                // invoked during command-line scene construction. The scene is
                // still built in batch; genuine annotation pixels are captured
                // later by the explicit runtime-only evidence flag.
                BuildScene(false);
                EditorApplication.Exit(0);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                EditorApplication.Exit(2);
            }
        }

        [MenuItem("Strategy Defense/Breakthrough/Build Windows Player")]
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

        [MenuItem("Strategy Defense/Breakthrough/Restore Legacy Build Settings")]
        public static void RestoreLegacyBuildSettingsFromMenu()
        {
            RestoreLegacyBuildSettings();
        }

        /// <summary>
        /// One-shot recovery for an EditorBuildSettings asset that was left with
        /// only the isolated breakthrough scene. This changes no scene content:
        /// it restores the existing NO328 production scene as an enabled project
        /// entry and keeps the independent breakthrough scene available beside it.
        /// </summary>
        public static void RestoreLegacyBuildSettingsBatch()
        {
            try
            {
                RestoreLegacyBuildSettings();
                EditorApplication.Exit(0);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                EditorApplication.Exit(2);
            }
        }

        private static void RestoreLegacyBuildSettings()
        {
            string legacyGuidText = AssetDatabase.AssetPathToGUID(SourceProductionScene);
            if (string.IsNullOrEmpty(legacyGuidText))
                throw new FileNotFoundException(
                    "Legacy NO328 production scene is unavailable: " + SourceProductionScene);

            var restored = new List<EditorBuildSettingsScene>
            {
                new EditorBuildSettingsScene(new GUID(legacyGuidText), true)
            };
            string breakthroughGuidText = AssetDatabase.AssetPathToGUID(OutputScene);
            if (!string.IsNullOrEmpty(breakthroughGuidText))
                restored.Add(new EditorBuildSettingsScene(new GUID(breakthroughGuidText), true));

            EditorBuildSettings.scenes = restored.ToArray();
            AssetDatabase.SaveAssets();

            EditorBuildSettingsScene legacy = EditorBuildSettings.scenes.FirstOrDefault(scene =>
                scene != null
                && scene.enabled
                && string.Equals(scene.path, SourceProductionScene, StringComparison.Ordinal));
            if (legacy == null
                || !string.Equals(legacy.guid.ToString(), legacyGuidText, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException(
                    "EditorBuildSettings did not persist the enabled legacy NO328 production scene GUID.");

            Debug.Log("[BREAKTHROUGH_LEGACY_BUILD_SETTINGS_RESTORED] legacy="
                + SourceProductionScene + " guid=" + legacyGuidText
                + " sceneCount=" + EditorBuildSettings.scenes.Length);
        }

        private static SidecarBundleInfo BuildScene(bool captureAnnotation = true)
        {
            SidecarBundleInfo sidecar = ValidateSidecarBundle();
            ValidateAssets();
            EnsureFolders();
            BreakthroughMapBindingDefinition binding = ReadCanonical();
            ValidateBinding(binding);
            CopyCanonicalMirror();
            LoadPresentationAssets();

            string originalPath = AssetAbsolute(OriginalTarboScene);
            string sourcePath = AssetAbsolute(SourceProductionScene);
            string originalBefore = Sha256(originalPath);
            string sourceBefore = Sha256(sourcePath);

            if (AssetDatabase.LoadAssetAtPath<SceneAsset>(OutputScene) != null)
                AssetDatabase.DeleteAsset(OutputScene);
            if (!AssetDatabase.CopyAsset(SourceProductionScene, OutputScene))
                throw new InvalidOperationException("Unable to create independent breakthrough scene copy.");
            AssetDatabase.ImportAsset(OutputScene, ImportAssetOptions.ForceSynchronousImport);
            Scene scene = EditorSceneManager.OpenScene(OutputScene, OpenSceneMode.Single);
            DisableOldModePresentation(scene);

            Transform environment = FindTransform(scene, binding.sceneBinding.environmentRootPath);
            if (environment == null)
                throw new InvalidDataException("Environment root path does not resolve: "
                    + binding.sceneBinding.environmentRootPath);
            Transform deployMainSource = RequireTransform(scene, binding.deploymentZones.DEPLOY_MAIN.sceneObjectPath);
            Transform deployFlankSource = RequireTransform(scene, binding.deploymentZones.DEPLOY_FLANK.sceneObjectPath);
            Transform towerSource = RequireTransform(scene, binding.structures.TOWER_01.sceneObjectPath);
            Transform coreSource = RequireTransform(scene, binding.structures.CORE_01.sceneObjectPath);

            GameObject root = new GameObject("NO328_CORE_VISIBLE_STATION_LIVENESS_FIX_V1");
            GameObject runtimeRoot = Child(root.transform, "Breakthrough Live Presentation Runtime");
            GameObject markerRoot = Child(root.transform, "Breakthrough Canonical Scene Markers");
            GameObject annotationRoot = Child(root.transform, "Breakthrough Annotation Evidence - Default Off");

            var ground = runtimeRoot.AddComponent<NO328GroundSurfaceRaycaster>();
            ground.requiredGroundLayerName = "Ground";
            if (!ground.ConfigureMaskFromRequiredLayer())
                throw new InvalidOperationException("Ground layer is missing.");
            int groundCount = scene.GetRootGameObjects()
                .SelectMany(value => value.GetComponentsInChildren<MeshCollider>(true))
                .Count(value => value.gameObject.layer == LayerMask.NameToLayer("Ground"));
            if (groundCount == 0) throw new InvalidDataException("No dedicated Ground MeshCollider exists.");

            var loader = runtimeRoot.AddComponent<BreakthroughMapBindingLoader>();
            loader.relativePath = "config/maps/" + BreakthroughMapBindingLoader.CanonicalFileName;
            var coordinates = runtimeRoot.AddComponent<BreakthroughMapCoordinateAdapter>();
            coordinates.bindingLoader = loader;
            coordinates.groundSurface = ground;

            Camera camera = BuildCamera(root.transform, binding, ground);
            G45CameraController cameraController = camera.GetComponent<G45CameraController>();
            BreakthroughChineseHud hud = BuildHud(runtimeRoot.transform);

            var markerList = new List<BreakthroughSceneMarker>();
            var zones = new List<BreakthroughDeploymentZonePresenter>();
            zones.Add(BuildZone(
                root.transform,
                markerRoot.transform,
                binding,
                binding.deploymentZones.DEPLOY_MAIN,
                deployMainSource,
                coordinates,
                ground,
                hud.transform,
                markerList));
            zones.Add(BuildZone(
                root.transform,
                markerRoot.transform,
                binding,
                binding.deploymentZones.DEPLOY_FLANK,
                deployFlankSource,
                coordinates,
                ground,
                hud.transform,
                markerList));

            var structures = new List<BreakthroughStructurePresenter>
            {
                BuildStructure(
                    root.transform,
                    markerRoot.transform,
                    binding,
                    binding.structures.TOWER_01,
                    towerSource,
                    towerMaterial,
                    coordinates,
                    ground,
                    hud.transform,
                    markerList),
                BuildStructure(
                    root.transform,
                    markerRoot.transform,
                    binding,
                    binding.structures.CORE_01,
                    coreSource,
                    coreMaterial,
                    coordinates,
                    ground,
                    hud.transform,
                    markerList)
            };

            BuildCanonicalMarkers(binding, markerRoot.transform, annotationRoot.transform,
                coordinates, ground, markerList);
            BuildAnnotation(binding, annotationRoot.transform, coordinates, ground, camera);
            annotationRoot.SetActive(false);

            var presentation = runtimeRoot.AddComponent<BreakthroughPresentationController>();
            presentation.coordinates = coordinates;
            presentation.structurePresenters = structures.ToArray();
            presentation.deploymentPresenters = zones.ToArray();
            presentation.infantryPrefab = Load<GameObject>(InfantryPrefab);
            presentation.spearmanPrefab = Load<GameObject>(SpearmanPrefab);
            presentation.archerPrefab = Load<GameObject>(ArcherPrefab);
            presentation.shieldPrefab = Load<GameObject>(ShieldPrefab);

            var runtimeEvidence = runtimeRoot.AddComponent<G45RuntimeEvidence>();
            runtimeEvidence.videoFramesPerSecond = 8;
            runtimeEvidence.videoJpegQuality = 72;
            runtimeEvidence.forceWindowsEvidenceResolution = true;
            runtimeEvidence.ConfigureOutputProfile(
                "NO328_CORE_VISIBLE_STATION_LIVENESS_FIX_真实连续流程_01.avi",
                "NO328_CORE_VISIBLE_STATION_LIVENESS_FIX_WINDOWS_RUNTIME_METRICS_01.json");
            foreach (BreakthroughStructurePresenter presenter in structures)
                if (presenter != null) presenter.runtimeEvidence = runtimeEvidence;

            CalculateAnnotationOverview(camera, binding, ground,
                out Vector3 annotationCameraPosition,
                out float annotationOrthographicSize);
            var annotationCapture = runtimeRoot.AddComponent<BreakthroughAnnotationEvidenceCapture>();
            annotationCapture.annotationRoot = annotationRoot;
            annotationCapture.worldCamera = camera;
            annotationCapture.evidence = runtimeEvidence;
            annotationCapture.annotationCameraPosition = annotationCameraPosition;
            annotationCapture.annotationOrthographicSize = annotationOrthographicSize;

            var bridge = runtimeRoot.AddComponent<BreakthroughGameplayBridgeClient>();
            bridge.bridgeBaseUrl = "http://127.0.0.1:4320";
            bridge.worldCamera = camera;
            bridge.mapBinding = loader;
            bridge.coordinates = coordinates;
            bridge.groundSurface = ground;
            bridge.presentation = presentation;
            bridge.hud = hud;
            bridge.cameraController = cameraController;
            bridge.evidence = runtimeEvidence;
            bridge.expectedConfigId = RulesConfigId;
            bridge.expectedConfigVersion = RulesConfigVersion;
            bridge.expectedRulesBuildId = RulesBuildId;
            bridge.expectedRulesBuildHash = RulesBuildHash;
            bridge.expectedBundleId = BundleId;
            bridge.expectedBundleHash = sidecar.bundleHash;
            bridge.expectedBundleFileSha256 = sidecar.fileSha256;

            var manifest = root.AddComponent<BreakthroughSceneManifest>();
            manifest.modeId = binding.modeId;
            manifest.mapId = binding.mapId;
            manifest.layoutId = binding.layoutId;
            manifest.mapLayoutVersion = binding.mapLayoutVersion;
            manifest.contentHash = binding.contentHash;
            manifest.canonicalRelativePath = CanonicalRelative;
            manifest.canonicalFileSha256 = Sha256(CanonicalAbsolute());
            manifest.sourceProductionScene = SourceProductionScene;
            manifest.originalTarboScene = OriginalTarboScene;
            manifest.originalTarboSceneSha256 = originalBefore;
            manifest.environmentRootPath = binding.sceneBinding.environmentRootPath;
            manifest.groundLayerName = "Ground";
            manifest.markerCount = markerList.Count;
            manifest.groundMeshColliderCount = groundCount;
            manifest.sourceScenePreserved = true;
            manifest.canonicalMirrorByteIdentical = CanonicalBytesEqual();
            manifest.markerRoundTripPassed = ValidateMarkerRoundTrip(binding, markerList);
            manifest.knownLayoutConstraint =
                "CORE_01 retains three west-frontage seed points; Simulation expands them into deterministic, role-aware, reserved melee/ranged attack positions with range/LOS/path/space validation.";
            if (!manifest.markerRoundTripPassed)
                throw new InvalidDataException("Scene marker round-trip failed.");

            EditorSceneManager.MarkSceneDirty(scene);
            if (!EditorSceneManager.SaveScene(scene, OutputScene))
                throw new IOException("Unable to save breakthrough scene.");
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();

            string evidence = EvidenceAbsolute();
            Directory.CreateDirectory(evidence);
            string markerExport = Path.Combine(evidence, "NO328_BREAKTHROUGH_SCENE_MARKERS.json");
            WriteMarkerExport(markerExport, binding, markerList);
            string annotationImage = captureAnnotation
                ? CaptureAnnotation(camera, annotationRoot, evidence, binding, ground)
                : "RUNTIME_EVIDENCE_DIRECTORY/01_NO328_BREAKTHROUGH_MAP_ANNOTATED.png";
            string pointerCalibration = Path.Combine(evidence, "NO328_BREAKTHROUGH_POINTER_CALIBRATION.json");
            WritePointerCalibration(pointerCalibration, camera, binding, coordinates, ground);

            string originalAfter = Sha256(originalPath);
            string sourceAfter = Sha256(sourcePath);
            if (!string.Equals(originalBefore, originalAfter, StringComparison.Ordinal)
                || !string.Equals(sourceBefore, sourceAfter, StringComparison.Ordinal))
                throw new InvalidDataException("A preserved source scene changed during build.");

            var buildEvidence = new BuildEvidence
            {
                generatedAtUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                engineVersion = Application.unityVersion,
                sourceProductionScene = SourceProductionScene,
                outputScene = OutputScene,
                originalTarboScene = OriginalTarboScene,
                originalTarboSha256Before = originalBefore,
                originalTarboSha256After = originalAfter,
                originalTarboUnchanged = originalBefore == originalAfter,
                sourceProductionSha256Before = sourceBefore,
                sourceProductionSha256After = sourceAfter,
                sourceProductionUnchanged = sourceBefore == sourceAfter,
                canonicalPath = CanonicalRelative,
                canonicalContentHash = binding.contentHash,
                canonicalFileSha256 = Sha256(CanonicalAbsolute()),
                streamingMirrorFileSha256 = Sha256(AssetAbsolute(StreamingAsset)),
                canonicalMirrorByteIdentical = CanonicalBytesEqual(),
                scenePathsResolved = true,
                markerRoundTripPassed = manifest.markerRoundTripPassed,
                markerCount = markerList.Count,
                groundMeshColliderCount = groundCount,
                annotationImage = annotationImage,
                annotationCaptureManifest = captureAnnotation
                    ? "NOT_REQUIRED_FOR_EDITOR_CAPTURE"
                    : "RUNTIME_EVIDENCE_DIRECTORY/NO328_BREAKTHROUGH_ANNOTATION_CAPTURE.json",
                annotationCaptureStatus = captureAnnotation
                    ? "EDITOR_RENDER_CAPTURED"
                    : "PENDING_RUNTIME_CAPTURE_MANIFEST",
                annotationRuntimeFlag = "-breakthroughCaptureAnnotation",
                markerExport = markerExport,
                pointerCalibration = pointerCalibration,
                playableBoundaryAnnotated = true,
                defaultBattleCameraCoverageAnnotated = true,
                lineOfSightBlockerCountAnnotated = binding.lineOfSightBlockerIds.Length,
                towerRangeAuthority =
                    "178.25 gameplay units (17.825 world units), measured from TOWER_01 footprint boundary; target role radius is an additional runtime allowance.",
                defenderInitialPositions = new[]
                {
                    "red-infantry-front=(620,350)",
                    "red-shield-core=(390,545)",
                    "red-spearman-reserve=(256,450)",
                    "red-archer-reserve=(284,470)"
                },
                resolvedSourceObjects = new[]
                {
                    binding.sceneBinding.environmentRootPath,
                    binding.deploymentZones.DEPLOY_MAIN.sceneObjectPath,
                    binding.deploymentZones.DEPLOY_FLANK.sceneObjectPath,
                    binding.structures.TOWER_01.sceneObjectPath,
                    binding.structures.CORE_01.sceneObjectPath
                },
                coreVisualPrefab = CoreCommandBuildingPrefab,
                coreVisualNativeRendererBounds = "8.440176 x 7.144075 x 8.456396 world units",
                coreVisualRuntimeMaterial = CoreCommandBuildingUrpMaterial,
                coreVisualUniformScale = CoreCommandBuildingScale,
                coreVisualGroundClearance = CoreCommandBuildingGroundClearance,
                coreVisualFinalFootprint = "7.933765 x 7.949012 world units inside existing 8 x 8 gameplay footprint",
                legacyCorePlatformRendererHidden = coreSource
                    .GetComponentsInChildren<Renderer>(true)
                    .All(value => !value.enabled),
                knownLayoutConstraint = manifest.knownLayoutConstraint,
                result = "PASS"
            };
            File.WriteAllText(
                Path.Combine(evidence, "NO328_CORE_VISIBLE_STATION_LIVENESS_FIX_SCENE_BUILD.json"),
                JsonUtility.ToJson(buildEvidence, true),
                new UTF8Encoding(false));

            Debug.Log("[BREAKTHROUGH_SCENE_READY] scene=" + OutputScene
                + " hash=" + binding.contentHash + " markers=" + markerList.Count);
            return sidecar;
        }

        private static void BuildWindows()
        {
            SidecarBundleInfo sidecar = BuildScene(false);
            EditorBuildSettingsScene[] previousScenes = EditorBuildSettings.scenes;
            try
            {
                // The isolated build contains only the breakthrough scene, while
                // the project's ordinary build-scene list is restored even when
                // build target switching or BuildPlayer throws.
                EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(OutputScene, true) };
                if (!EditorUserBuildSettings.SwitchActiveBuildTarget(
                        BuildTargetGroup.Standalone,
                        BuildTarget.StandaloneWindows64))
                    throw new InvalidOperationException("Unable to switch to Windows x86_64.");

                // Keep the standalone data path below the legacy Mono/Windows
                // MAX_PATH boundary. The repository root is already long, and
                // StreamingAssets appends the versioned canonical file name.
                string output = Path.Combine(ProjectRoot(), "Builds", "NO328CoreStationR5");
                Directory.CreateDirectory(output);
                string executable = Path.Combine(output, "StrategyDefenseNO328R5.exe");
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
                    throw new InvalidOperationException("Breakthrough Windows build failed: " + report.summary.result);

                string bridgeBundle = BundleSidecar(output, sidecar);
                string launcher = WriteLauncher(output);
                string[] files = Directory.GetFiles(output, "*", SearchOption.AllDirectories);
                BreakthroughMapBindingDefinition binding = ReadCanonical();
                var evidence = new WindowsBuildEvidence
                {
                    generatedAtUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                    engineVersion = Application.unityVersion,
                    scene = OutputScene,
                    executable = executable,
                    result = report.summary.result.ToString(),
                    buildSeconds = timer.Elapsed.TotalSeconds,
                    outputBytes = files.Sum(path => new FileInfo(path).Length),
                    outputFileCount = files.Length,
                    errors = report.summary.totalErrors,
                    warnings = report.summary.totalWarnings,
                    bridgeBundled = File.Exists(bridgeBundle),
                    bridgeBundle = bridgeBundle,
                    bridgeSourceSha256 = sidecar.fileSha256,
                    bridgeBundleSha256 = Sha256(bridgeBundle),
                    bridgeFreshnessValidated = sidecar.freshnessValidated,
                    configId = RulesConfigId,
                    configVersion = RulesConfigVersion,
                    rulesBuildId = RulesBuildId,
                    rulesBuildHash = RulesBuildHash,
                    bundleId = BundleId,
                    bundleHash = sidecar.bundleHash,
                    launcher = launcher,
                    canonicalContentHash = binding.contentHash
                };
                File.WriteAllText(
                    Path.Combine(output, "NO328_CORE_VISIBLE_STATION_LIVENESS_FIX_WINDOWS_BUILD.json"),
                    JsonUtility.ToJson(evidence, true),
                    new UTF8Encoding(false));
                Debug.Log("[BREAKTHROUGH_WINDOWS_BUILD_READY] " + executable);
            }
            finally
            {
                EditorBuildSettings.scenes = previousScenes;
            }
        }

        private static void DisableOldModePresentation(Scene scene)
        {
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
                if (exactNames.Contains(go.name)
                    || go.name.StartsWith("ObjectiveCapture_", StringComparison.Ordinal)
                    || go.name.StartsWith("DeploymentZone_", StringComparison.Ordinal))
                    go.SetActive(false);
            }
        }

        private static Camera BuildCamera(
            Transform parent,
            BreakthroughMapBindingDefinition binding,
            NO328GroundSurfaceRaycaster ground)
        {
            GameObject go = new GameObject("Breakthrough Main Camera - 1280x720 Battle View",
                typeof(Camera), typeof(AudioListener), typeof(G45CameraController));
            go.tag = "MainCamera";
            go.transform.SetParent(parent, false);
            Camera camera = go.GetComponent<Camera>();
            camera.orthographic = true;
            camera.orthographicSize = 21.5f;
            camera.nearClipPlane = 0.1f;
            camera.farClipPlane = 500f;
            camera.clearFlags = CameraClearFlags.Skybox;
            // The real battle viewport lives between the fixed 80 px top HUD and
            // 146 px bottom HUD at the 1280x720 reference resolution. Rendering
            // the world into that safe region keeps both deployment zones and
            // both structure targets truthfully clickable without changing any
            // canonical gameplay coordinate or camera/vision semantics.
            camera.rect = new Rect(0f, 146f / 720f, 1f, (640f - 146f) / 720f);
            // The versioned map binding owns the repaired battle focus. It is
            // the audited centroid of both legal deployment zones plus the two
            // active structures, not the imported author's showcase centre.
            BreakthroughPoint2Dto gameplayFocus = binding.cameraBounds.defaultFocus;
            Vector3 focus = MapWorld(binding, gameplayFocus, ground);
            go.transform.rotation = Quaternion.Euler(52f, 135f, 0f);
            go.transform.position = focus - go.transform.forward * 92f;

            G45CameraController controller = go.GetComponent<G45CameraController>();
            controller.controlledCamera = camera;
            controller.homeTarget = focus;
            controller.battleOrthographicSize = 21.5f;
            controller.overviewOrthographicSize = 55f;
            controller.minOrthographicSize = 12f;
            controller.maxOrthographicSize = 58f;
            Vector3 min = MapWorld(binding,
                new BreakthroughPoint2Dto { x = binding.cameraBounds.minX, y = binding.cameraBounds.minY }, ground);
            Vector3 max = MapWorld(binding,
                new BreakthroughPoint2Dto { x = binding.cameraBounds.maxX, y = binding.cameraBounds.maxY }, ground);
            controller.xLimits = new Vector2(Mathf.Min(min.x, max.x), Mathf.Max(min.x, max.x));
            controller.zLimits = new Vector2(Mathf.Min(min.z, max.z), Mathf.Max(min.z, max.z));
            controller.dragWorldPerPixel = 0.045f;
            return camera;
        }

        private static BreakthroughChineseHud BuildHud(Transform parent)
        {
            GameObject eventSystem = new GameObject("Breakthrough EventSystem",
                typeof(EventSystem), typeof(StandaloneInputModule));
            eventSystem.transform.SetParent(parent, false);

            GameObject canvasObject = new GameObject("Breakthrough Chinese Player HUD",
                typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster), typeof(BreakthroughChineseHud));
            canvasObject.transform.SetParent(parent, false);
            Canvas canvas = canvasObject.GetComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            canvas.sortingOrder = 30;
            CanvasScaler scaler = canvasObject.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1280f, 720f);
            scaler.matchWidthOrHeight = 0.5f;
            BreakthroughChineseHud hud = canvasObject.GetComponent<BreakthroughChineseHud>();

            RectTransform top = Panel(canvasObject.transform, "HUD_TOP_BAR", new Color(0.025f, 0.09f, 0.14f, 0.91f));
            SetRect(top, 0f, 640f, 1280f, 80f);
            hud.titleText = Label(top, "HUD_TITLE_MY_ATTACK", "我方进攻", 24, TextAnchor.MiddleLeft,
                new Rect(32f, 16f, 250f, 48f));
            hud.objectiveText = Label(top, "HUD_OBJECTIVE", "摧毁敌方指挥所", 19, TextAnchor.MiddleLeft,
                new Rect(185f, 18f, 300f, 44f));
            hud.timerText = Label(top, "HUD_TIMER", "准备  00:15", 34, TextAnchor.MiddleCenter,
                new Rect(510f, 10f, 260f, 60f));
            hud.defenderText = Label(top, "HUD_DEFENDER", "敌方防守", 24, TextAnchor.MiddleRight,
                new Rect(1000f, 16f, 245f, 48f));

            RectTransform bottom = Panel(canvasObject.transform, "HUD_BOTTOM_BAR", new Color(0.025f, 0.09f, 0.14f, 0.93f));
            SetRect(bottom, 0f, 0f, 1280f, 146f);
            hud.remainingText = Label(bottom, "HUD_REMAINING", "待出战：6队", 18, TextAnchor.UpperLeft,
                new Rect(20f, 112f, 260f, 28f));

            hud.infantryButton = Button(bottom, "BTN_ROLE_INFANTRY", new Rect(20f, 14f, 100f, 92f), out hud.infantryText);
            hud.spearmanButton = Button(bottom, "BTN_ROLE_SPEARMAN", new Rect(132f, 14f, 100f, 92f), out hud.spearmanText);
            hud.archerButton = Button(bottom, "BTN_ROLE_ARCHER", new Rect(244f, 14f, 100f, 92f), out hud.archerText);
            hud.shieldButton = Button(bottom, "BTN_ROLE_SHIELD", new Rect(356f, 14f, 100f, 92f), out hud.shieldText);
            hud.infantryText.text = "步兵\n2队";
            hud.spearmanText.text = "长枪兵\n1队";
            hud.archerText.text = "弓兵\n2队";
            hud.shieldText.text = "盾兵\n1队";

            hud.startButton = Button(bottom, "BTN_START_ATTACK", new Rect(500f, 26f, 174f, 70f), out Text start);
            start.text = "开始进攻";
            hud.cancelButton = Button(bottom, "BTN_CANCEL", new Rect(690f, 26f, 110f, 70f), out Text cancel);
            cancel.text = "取消";
            hud.rallyButton = Button(bottom, "BTN_RALLY", new Rect(816f, 18f, 150f, 84f), out hud.rallyText);
            hud.rallyText.text = "集结\n剩余 1 次";
            hud.moreButton = Button(bottom, "BTN_MORE", new Rect(980f, 18f, 88f, 84f), out Text more);
            more.text = "更多";
            hud.restartButton = Button(bottom, "BTN_RESTART", new Rect(1080f, 18f, 174f, 40f), out Text restart);
            restart.text = "重新开始";
            hud.returnHomeButton = Button(bottom, "BTN_RETURN_HOME", new Rect(1080f, 66f, 84f, 40f), out Text home);
            home.text = "回村";
            hud.overviewButton = Button(bottom, "BTN_OVERVIEW", new Rect(1170f, 66f, 84f, 40f), out Text overview);
            overview.text = "总览";

            hud.messageText = Label(canvasObject.transform, "HUD_MESSAGE", string.Empty, 18,
                TextAnchor.MiddleCenter, new Rect(300f, 154f, 680f, 42f));
            hud.messageText.color = new Color(1f, 0.9f, 0.5f, 1f);
            RectTransform result = Panel(canvasObject.transform, "HUD_RESULT_PANEL", new Color(0.02f, 0.07f, 0.11f, 0.94f));
            SetRect(result, 390f, 215f, 500f, 260f);
            hud.resultPanel = result.gameObject;
            hud.resultText = Label(result, "HUD_RESULT_TEXT", "", 24, TextAnchor.MiddleCenter,
                new Rect(24f, 24f, 452f, 212f));
            result.gameObject.SetActive(false);
            return hud;
        }

        private static BreakthroughDeploymentZonePresenter BuildZone(
            Transform root,
            Transform markerRoot,
            BreakthroughMapBindingDefinition binding,
            BreakthroughZoneDto zone,
            Transform source,
            BreakthroughMapCoordinateAdapter coordinates,
            NO328GroundSurfaceRaycaster ground,
            Transform overlayRoot,
            ICollection<BreakthroughSceneMarker> markers)
        {
            GameObject zoneObject = Child(root, zone.id + " - Live Deployment Zone");
            zoneObject.transform.position = MapWorld(binding, zone.center, ground);
            var presenter = zoneObject.AddComponent<BreakthroughDeploymentZonePresenter>();
            presenter.zoneId = zone.id;
            float radius = zone.radius * binding.coordinateMapping.worldUnitsPerGameplayUnit;
            presenter.ringRenderer = Ring(zoneObject.transform, "Deployment Ring", radius, deployMaterial);
            presenter.fillRenderer = FilledDisc(
                zoneObject.transform,
                "Deployment Ground Fill",
                radius * 0.93f,
                deployFillMaterial);
            presenter.shortLabel = WorldLabel(
                zoneObject.transform,
                string.Equals(zone.id, "DEPLOY_MAIN", StringComparison.Ordinal)
                    ? "主路出兵区"
                    : "侧路出兵区",
                new Vector3(0f, 2.1f, 0f));
            presenter.shortLabel.color = new Color(0.72f, 0.96f, 1f, 1f);
            presenter.screenLabel = Label(
                overlayRoot,
                "HUD_DEPLOYMENT_LABEL_" + zone.id,
                string.Equals(zone.id, "DEPLOY_MAIN", StringComparison.Ordinal)
                    ? "主路出兵区"
                    : "侧路出兵区",
                19,
                TextAnchor.MiddleCenter,
                new Rect(0f, 0f, 132f, 34f));
            presenter.screenLabel.color = new Color(0.75f, 0.96f, 1f, 1f);
            presenter.screenLabel.raycastTarget = false;
            var zoneOutline = presenter.screenLabel.gameObject.AddComponent<Outline>();
            zoneOutline.effectColor = new Color(0.01f, 0.08f, 0.12f, 0.95f);
            zoneOutline.effectDistance = new Vector2(2f, -2f);
            presenter.screenLabelCanvas = overlayRoot.GetComponent<RectTransform>();
            presenter.blockedMarkerRenderer = Ring(
                zoneObject.transform,
                "Blocked Position Feedback",
                1.15f,
                deployBlockedMaterial);
            presenter.blockedMarkerRenderer.gameObject.SetActive(false);
            presenter.blockedFeedbackSeconds = 2f;
            AddMarker(zoneObject, BreakthroughMarkerKind.DeploymentZone, zone.id, zone.center,
                zone.radius, -1, zone.sceneObjectPath, binding.contentHash, markers);
            return presenter;
        }

        private static BreakthroughStructurePresenter BuildStructure(
            Transform root,
            Transform markerRoot,
            BreakthroughMapBindingDefinition binding,
            BreakthroughStructureDto structure,
            Transform source,
            Material material,
            BreakthroughMapCoordinateAdapter coordinates,
            NO328GroundSurfaceRaycaster ground,
            Transform overlayRoot,
            ICollection<BreakthroughSceneMarker> markers)
        {
            GameObject go = Child(root, structure.id + " - Live Structure Presentation");
            go.transform.position = MapWorld(binding, structure.center, ground);
            Transform presentationVisual = source;
            string sourceAssetPath = structure.sceneObjectPath;
            if (string.Equals(structure.id, "CORE_01", StringComparison.Ordinal))
            {
                // The canonical scene binding historically pointed at a flat
                // TB_BuildingPoint placement platform. Keep that source object
                // and all gameplay topology intact in this isolated scene copy,
                // but remove only its misleading renderer and put one real,
                // authorized full building at the same authoritative center.
                foreach (Renderer oldRenderer in source.GetComponentsInChildren<Renderer>(true))
                    oldRenderer.enabled = false;
                GameObject prefab = Load<GameObject>(CoreCommandBuildingPrefab);
                GameObject commandBuilding = (GameObject)PrefabUtility.InstantiatePrefab(prefab, go.transform);
                if (commandBuilding == null)
                    throw new InvalidOperationException("Unable to instantiate CORE_01 command building: "
                        + CoreCommandBuildingPrefab);
                commandBuilding.name = "CORE_01 Command Building - TB_Barracks_Lvl3";
                commandBuilding.SetActive(true);
                commandBuilding.transform.localPosition = Vector3.up * CoreCommandBuildingGroundClearance;
                // The prefab doors are on local -Z. Yaw 90 makes them face the
                // existing west approach without changing the logical center.
                commandBuilding.transform.localRotation = Quaternion.Euler(0f, 90f, 0f);
                commandBuilding.transform.localScale = Vector3.one * CoreCommandBuildingScale;
                Material urpCoreMaterial = Load<Material>(CoreCommandBuildingUrpMaterial);
                Renderer[] commandRenderers = commandBuilding.GetComponentsInChildren<Renderer>(true);
                if (commandRenderers.Length != 3)
                    throw new InvalidDataException("CORE_01 command building must retain its three audited renderers.");
                foreach (Renderer renderer in commandRenderers)
                {
                    renderer.gameObject.SetActive(true);
                    renderer.enabled = true;
                    int slots = Mathf.Max(1, renderer.sharedMaterials.Length);
                    renderer.sharedMaterials = Enumerable.Repeat(urpCoreMaterial, slots).ToArray();
                    renderer.shadowCastingMode = ShadowCastingMode.On;
                    renderer.receiveShadows = true;
                }
                presentationVisual = commandBuilding.transform;
                sourceAssetPath = CoreCommandBuildingPrefab;
            }

            var presenter = go.AddComponent<BreakthroughStructurePresenter>();
            presenter.structureId = structure.id;
            presenter.sourceAssetPath = sourceAssetPath;
            presenter.sourceVisual = presentationVisual;
            presenter.legacySourceVisual = source;
            Renderer ring = Ring(go.transform, "Structure Target Ring", 5.2f, material);
            presenter.feedbackRenderer = ring;
            Bounds bounds = BoundsOf(presentationVisual.GetComponentsInChildren<Renderer>(true));
            float topLocalY = Mathf.Max(4.2f,
                go.transform.InverseTransformPoint(new Vector3(
                    go.transform.position.x,
                    bounds.max.y,
                    go.transform.position.z)).y);
            TextMesh label = WorldLabel(go.transform,
                structure.id == "TOWER_01" ? "防御塔" : "敌方指挥所",
                new Vector3(0f, topLocalY + 1.15f, 0f));
            presenter.worldLabel = label;
            presenter.screenStatusLabel = Label(
                overlayRoot,
                "HUD_STRUCTURE_STATUS_" + structure.id,
                structure.id == "TOWER_01" ? "防御塔" : "敌方指挥所",
                18,
                TextAnchor.MiddleCenter,
                new Rect(0f, 0f, 220f, 34f));
            presenter.screenStatusLabel.color = Color.white;
            presenter.screenStatusLabel.raycastTarget = false;
            var structureOutline = presenter.screenStatusLabel.gameObject.AddComponent<Outline>();
            structureOutline.effectColor = new Color(0.01f, 0.04f, 0.06f, 0.96f);
            structureOutline.effectDistance = new Vector2(2f, -2f);
            presenter.screenLabelCanvas = overlayRoot.GetComponent<RectTransform>();
            TextMesh destroyedLabel = WorldLabel(go.transform,
                structure.id == "TOWER_01" ? "防御塔已摧毁" : "指挥所已摧毁",
                new Vector3(0f, topLocalY + 1.85f, 0f));
            destroyedLabel.color = new Color(1f, 0.68f, 0.3f, 1f);
            destroyedLabel.gameObject.SetActive(false);
            presenter.destroyedStatusLabel = destroyedLabel;
            Transform health = HealthBar(go.transform, material);
            health.parent.localPosition = new Vector3(0f, topLocalY + 0.55f, 0f);
            presenter.healthFill = health;
            GameObject muzzle = Child(go.transform, "Projectile Muzzle - Presentation Only");
            muzzle.transform.position = bounds.size.y > 0.01f
                ? new Vector3(bounds.center.x, bounds.max.y - 0.5f, bounds.center.z)
                : go.transform.position + Vector3.up * 4f;
            presenter.projectileMuzzle = muzzle.transform;
            var target = go.AddComponent<BoxCollider>();
            Bounds footprint = GameplayBounds(binding, structure.footprint, ground);
            target.center = go.transform.InverseTransformPoint(
                new Vector3(footprint.center.x, bounds.center.y, footprint.center.z));
            target.size = new Vector3(Mathf.Max(2f, footprint.size.x),
                Mathf.Max(7f, bounds.size.y + 0.5f), Mathf.Max(2f, footprint.size.z));
            target.isTrigger = true;
            AddMarker(go, BreakthroughMarkerKind.Structure, structure.id, structure.center,
                0f, -1, structure.sceneObjectPath, binding.contentHash, markers);
            return presenter;
        }

        private static void BuildCanonicalMarkers(
            BreakthroughMapBindingDefinition binding,
            Transform markerRoot,
            Transform annotationRoot,
            BreakthroughMapCoordinateAdapter coordinates,
            NO328GroundSurfaceRaycaster ground,
            ICollection<BreakthroughSceneMarker> markers)
        {
            AddPointMarker(binding, markerRoot, annotationRoot, ground, markers,
                BreakthroughMarkerKind.DefenderAnchor, "GARRISON_FRONT",
                binding.defenderAnchors.GARRISON_FRONT, annotationNeutralMaterial);
            AddPointMarker(binding, markerRoot, annotationRoot, ground, markers,
                BreakthroughMarkerKind.DefenderAnchor, "GARRISON_CORE",
                binding.defenderAnchors.GARRISON_CORE, annotationNeutralMaterial);
            AddPointMarker(binding, markerRoot, annotationRoot, ground, markers,
                BreakthroughMarkerKind.DefenderAnchor, "RESERVE_ANCHOR",
                binding.defenderAnchors.RESERVE_ANCHOR, annotationNeutralMaterial);

            AddSequenceMarkers(binding, markerRoot, annotationRoot, ground, markers,
                BreakthroughMarkerKind.ApproachWaypoint, "MAIN_APPROACH",
                binding.approaches.MAIN_APPROACH, annotationMainMaterial);
            AddSequenceMarkers(binding, markerRoot, annotationRoot, ground, markers,
                BreakthroughMarkerKind.ApproachWaypoint, "FLANK_APPROACH",
                binding.approaches.FLANK_APPROACH, annotationFlankMaterial);
            foreach (BreakthroughStructureDto structure in binding.structures.All())
            {
                AddSequenceMarkers(binding, markerRoot, annotationRoot, ground, markers,
                    BreakthroughMarkerKind.AttackStation, structure.id + "_ATTACK_STATION",
                    structure.attackStations, annotationNeutralMaterial);
                AddSequenceMarkers(binding, markerRoot, annotationRoot, ground, markers,
                    BreakthroughMarkerKind.FootprintCorner, structure.id + "_FOOTPRINT",
                    structure.footprint, annotationNeutralMaterial);
            }
            AddPointMarker(binding, markerRoot, annotationRoot, ground, markers,
                BreakthroughMarkerKind.CameraFocus, "DEFAULT_BATTLE_FOCUS",
                binding.cameraBounds.defaultFocus, annotationNeutralMaterial);
        }

        private static void BuildAnnotation(
            BreakthroughMapBindingDefinition binding,
            Transform annotationRoot,
            BreakthroughMapCoordinateAdapter coordinates,
            NO328GroundSurfaceRaycaster ground,
            Camera camera)
        {
            NO328MapGameplayDefinition navigation = ReadBaseNavigation();
            Line(annotationRoot, "MAIN_APPROACH - Actual Navigation", binding,
                binding.approaches.MAIN_APPROACH, ground, annotationMainMaterial, 0.28f);
            Line(annotationRoot, "FLANK_APPROACH - Actual Navigation", binding,
                binding.approaches.FLANK_APPROACH, ground, annotationFlankMaterial, 0.28f);

            BreakthroughPoint2Dto[] playable = navigation.groundNavigation.playableArea
                .Select(ToBreakthroughPoint)
                .ToArray();
            Line(annotationRoot, "PLAYABLE AREA - Navigation Authority", binding,
                playable, ground, annotationBoundaryMaterial, 0.34f, true);
            CreateAnnotationPin(annotationRoot, "PLAYABLE BOUNDARY",
                MapWorld(binding, playable[0], ground), annotationBoundaryMaterial);

            foreach (string blockerId in binding.lineOfSightBlockerIds)
            {
                BreakthroughPoint2Dto[] polygon = FindObstaclePolygon(binding, navigation, blockerId);
                string label = blockerId == "tower-cannon-l3-center-north"
                    ? "TOWER FOOTPRINT - SHOT SOURCE EXCLUDED"
                    : "LOS BLOCKER " + blockerId;
                Line(annotationRoot, label, binding, polygon, ground,
                    annotationLosMaterial, 0.38f, true);
                CreateAnnotationPin(annotationRoot, label,
                    MapWorld(binding, Centroid(polygon), ground), annotationLosMaterial);
            }

            const float towerRangeGameplay = 178.25f;
            BreakthroughPoint2Dto[] towerRange = RoundedFootprintRange(
                binding.structures.TOWER_01.footprint,
                towerRangeGameplay,
                10);
            Line(annotationRoot,
                "TOWER RANGE - 178.25 FROM FOOTPRINT BOUNDARY",
                binding,
                towerRange,
                ground,
                annotationLosMaterial,
                0.48f,
                true);
            float minTowerY = binding.structures.TOWER_01.footprint.Min(point => point.y);
            CreateAnnotationPin(annotationRoot,
                "TOWER RANGE 178.25 (17.825 WORLD) FROM FOOTPRINT",
                MapWorld(binding, new BreakthroughPoint2Dto
                {
                    x = binding.structures.TOWER_01.center.x,
                    y = minTowerY - towerRangeGameplay
                }, ground),
                annotationLosMaterial);

            BreakthroughPoint2Dto[] defaultCameraFootprint = CameraGroundFootprint(
                camera,
                binding,
                ground);
            Line(annotationRoot, "DEFAULT BATTLE CAMERA COVERAGE", binding,
                defaultCameraFootprint, ground, annotationCameraMaterial, 0.46f, true);
            CreateAnnotationPin(annotationRoot, "DEFAULT BATTLE CAMERA COVERAGE",
                MapWorld(binding, Centroid(defaultCameraFootprint), ground), annotationCameraMaterial);

            CreateAnnotationPin(annotationRoot, "DEFENDER 1 FRONT INFANTRY",
                MapWorld(binding, binding.defenderAnchors.GARRISON_FRONT, ground), annotationDefenderMaterial);
            CreateAnnotationPin(annotationRoot, "DEFENDER 2 CORE SHIELD",
                MapWorld(binding, binding.defenderAnchors.GARRISON_CORE, ground), annotationDefenderMaterial);
            CreateAnnotationPin(annotationRoot, "DEFENDER 3 RESERVE SPEARMAN",
                MapWorld(binding, new BreakthroughPoint2Dto { x = 256f, y = 450f }, ground), annotationDefenderMaterial);
            CreateAnnotationPin(annotationRoot, "DEFENDER 4 RESERVE ARCHER",
                MapWorld(binding, new BreakthroughPoint2Dto { x = 284f, y = 470f }, ground), annotationDefenderMaterial);

            foreach (Transform child in annotationRoot)
            {
                TextMesh text = child.GetComponentInChildren<TextMesh>(true);
                if (text != null) text.transform.rotation = camera.transform.rotation;
            }
        }

        private static NO328MapGameplayDefinition ReadBaseNavigation()
        {
            NO328MapGameplayDefinition definition = JsonUtility.FromJson<NO328MapGameplayDefinition>(
                File.ReadAllText(AssetAbsolute(BaseNavigationAsset), Encoding.UTF8));
            if (definition == null || definition.groundNavigation == null
                || definition.groundNavigation.playableArea == null
                || definition.groundNavigation.playableArea.Length < 3)
                throw new InvalidDataException("NO328 base navigation authority could not be read for annotation.");
            return definition;
        }

        private static BreakthroughPoint2Dto[] FindObstaclePolygon(
            BreakthroughMapBindingDefinition binding,
            NO328MapGameplayDefinition navigation,
            string id)
        {
            BreakthroughObstacleDto added = (binding.additionalNavigationObstacles
                    ?? Array.Empty<BreakthroughObstacleDto>())
                .FirstOrDefault(value => value != null
                    && string.Equals(value.id, id, StringComparison.Ordinal));
            if (added != null) return added.points;
            NO328GroundObstacleDto inherited = (navigation.groundNavigation.obstacles
                    ?? Array.Empty<NO328GroundObstacleDto>())
                .FirstOrDefault(value => value != null
                    && string.Equals(value.id, id, StringComparison.Ordinal));
            if (inherited == null)
                throw new InvalidDataException("Line-of-sight blocker does not resolve in combined navigation: " + id);
            return inherited.points.Select(ToBreakthroughPoint).ToArray();
        }

        private static BreakthroughPoint2Dto ToBreakthroughPoint(NO328Point2Dto point)
        {
            return new BreakthroughPoint2Dto { x = point.x, y = point.y };
        }

        private static BreakthroughPoint2Dto Centroid(BreakthroughPoint2Dto[] points)
        {
            return new BreakthroughPoint2Dto
            {
                x = points.Average(point => point.x),
                y = points.Average(point => point.y)
            };
        }

        private static BreakthroughPoint2Dto[] RoundedFootprintRange(
            BreakthroughPoint2Dto[] footprint,
            float radius,
            int segmentsPerCorner)
        {
            float minX = footprint.Min(point => point.x);
            float maxX = footprint.Max(point => point.x);
            float minY = footprint.Min(point => point.y);
            float maxY = footprint.Max(point => point.y);
            var result = new List<BreakthroughPoint2Dto>();
            AddArc(result, minX, minY, radius, 180f, 270f, segmentsPerCorner);
            AddArc(result, maxX, minY, radius, 270f, 360f, segmentsPerCorner);
            AddArc(result, maxX, maxY, radius, 0f, 90f, segmentsPerCorner);
            AddArc(result, minX, maxY, radius, 90f, 180f, segmentsPerCorner);
            return result.ToArray();
        }

        private static void AddArc(
            ICollection<BreakthroughPoint2Dto> points,
            float centerX,
            float centerY,
            float radius,
            float startDegrees,
            float endDegrees,
            int segments)
        {
            for (int index = 0; index <= segments; index++)
            {
                float radians = Mathf.Lerp(startDegrees, endDegrees, index / (float)segments)
                    * Mathf.Deg2Rad;
                points.Add(new BreakthroughPoint2Dto
                {
                    x = centerX + Mathf.Cos(radians) * radius,
                    y = centerY + Mathf.Sin(radians) * radius
                });
            }
        }

        private static BreakthroughPoint2Dto[] CameraGroundFootprint(
            Camera camera,
            BreakthroughMapBindingDefinition binding,
            NO328GroundSurfaceRaycaster ground)
        {
            Vector2[] viewportCorners =
            {
                new Vector2(0f, 0f),
                new Vector2(1f, 0f),
                new Vector2(1f, 1f),
                new Vector2(0f, 1f)
            };
            var points = new List<BreakthroughPoint2Dto>();
            foreach (Vector2 corner in viewportCorners)
            {
                Ray ray = camera.ViewportPointToRay(new Vector3(corner.x, corner.y, 0f));
                Vector3 world;
                if (ground.TryRaycastGround(ray, 500f, out RaycastHit hit)) world = hit.point;
                else
                {
                    var plane = new Plane(Vector3.up, Vector3.zero);
                    if (!plane.Raycast(ray, out float distance))
                        throw new InvalidDataException("Default battle camera does not intersect gameplay ground.");
                    world = ray.GetPoint(distance);
                }
                points.Add(WorldToGameplay(binding, world));
            }
            return points.ToArray();
        }

        private static BreakthroughPoint2Dto WorldToGameplay(
            BreakthroughMapBindingDefinition binding,
            Vector3 world)
        {
            BreakthroughCoordinateMappingDto map = binding.coordinateMapping;
            Vector3 origin = new Vector3(map.worldOrigin.x, map.worldOrigin.y, map.worldOrigin.z);
            Vector3 xAxis = new Vector3(map.gameXWorldAxis.x, map.gameXWorldAxis.y, map.gameXWorldAxis.z);
            Vector3 yAxis = new Vector3(map.gameYWorldAxis.x, map.gameYWorldAxis.y, map.gameYWorldAxis.z);
            Vector3 delta = world - origin;
            float scale = map.worldUnitsPerGameplayUnit;
            return new BreakthroughPoint2Dto
            {
                x = map.gameplayOrigin.x + Vector3.Dot(delta, xAxis) / (scale * xAxis.sqrMagnitude),
                y = map.gameplayOrigin.y + Vector3.Dot(delta, yAxis) / (scale * yAxis.sqrMagnitude)
            };
        }

        private static void AddSequenceMarkers(
            BreakthroughMapBindingDefinition binding,
            Transform markerRoot,
            Transform annotationRoot,
            NO328GroundSurfaceRaycaster ground,
            ICollection<BreakthroughSceneMarker> markers,
            BreakthroughMarkerKind kind,
            string id,
            BreakthroughPoint2Dto[] points,
            Material material)
        {
            for (int index = 0; index < points.Length; index++)
            {
                BreakthroughPoint2Dto point = points[index];
                GameObject marker = Child(markerRoot, id + "_" + index.ToString("00"));
                marker.transform.position = MapWorld(binding, point, ground);
                AddMarker(marker, kind, id, point, 0f, index, string.Empty,
                    binding.contentHash, markers);
                CreateAnnotationPin(annotationRoot, id + " " + index, marker.transform.position, material);
            }
        }

        private static void AddPointMarker(
            BreakthroughMapBindingDefinition binding,
            Transform markerRoot,
            Transform annotationRoot,
            NO328GroundSurfaceRaycaster ground,
            ICollection<BreakthroughSceneMarker> markers,
            BreakthroughMarkerKind kind,
            string id,
            BreakthroughPoint2Dto point,
            Material material)
        {
            GameObject marker = Child(markerRoot, id);
            marker.transform.position = MapWorld(binding, point, ground);
            AddMarker(marker, kind, id, point, 0f, -1, string.Empty,
                binding.contentHash, markers);
            CreateAnnotationPin(annotationRoot, id, marker.transform.position, material);
        }

        private static void AddMarker(
            GameObject go,
            BreakthroughMarkerKind kind,
            string id,
            BreakthroughPoint2Dto point,
            float radius,
            int sequence,
            string sourcePath,
            string hash,
            ICollection<BreakthroughSceneMarker> markers)
        {
            BreakthroughSceneMarker marker = go.GetComponent<BreakthroughSceneMarker>()
                ?? go.AddComponent<BreakthroughSceneMarker>();
            marker.kind = kind;
            marker.bindingId = id;
            marker.sourceHierarchyPath = sourcePath ?? string.Empty;
            marker.gameplayX = point.x;
            marker.gameplayY = point.y;
            marker.gameplayRadius = radius;
            marker.sequence = sequence;
            marker.canonicalContentHash = hash;
            markers.Add(marker);
        }

        private static void CreateAnnotationPin(
            Transform parent,
            string label,
            Vector3 position,
            Material material)
        {
            GameObject root = Child(parent, "ANNOTATION_" + label);
            root.transform.position = position + Vector3.up * 0.12f;
            GameObject pin = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            pin.name = "Marker Pin";
            pin.transform.SetParent(root.transform, false);
            pin.transform.localScale = new Vector3(0.34f, 0.04f, 0.34f);
            Renderer renderer = pin.GetComponent<Renderer>();
            renderer.sharedMaterial = material;
            Collider collider = pin.GetComponent<Collider>();
            if (collider != null) UnityEngine.Object.DestroyImmediate(collider);
            WorldLabel(root.transform, label, new Vector3(0f, 0.6f, 0f));
        }

        private static void Line(
            Transform parent,
            string name,
            BreakthroughMapBindingDefinition binding,
            BreakthroughPoint2Dto[] points,
            NO328GroundSurfaceRaycaster ground,
            Material material,
            float width,
            bool loop = false)
        {
            GameObject go = Child(parent, name);
            LineRenderer line = go.AddComponent<LineRenderer>();
            line.useWorldSpace = true;
            line.positionCount = points.Length;
            for (int index = 0; index < points.Length; index++)
                line.SetPosition(index, MapWorld(binding, points[index], ground) + Vector3.up * 0.22f);
            line.startWidth = width;
            line.endWidth = width;
            line.numCapVertices = 3;
            line.numCornerVertices = 3;
            line.loop = loop;
            line.sharedMaterial = material;
        }

        private static bool ValidateMarkerRoundTrip(
            BreakthroughMapBindingDefinition binding,
            ICollection<BreakthroughSceneMarker> markers)
        {
            bool Match(string id, BreakthroughMarkerKind kind, BreakthroughPoint2Dto point, int sequence = -1)
            {
                return markers.Any(marker => marker != null
                    && marker.kind == kind
                    && string.Equals(marker.bindingId, id, StringComparison.Ordinal)
                    && marker.sequence == sequence
                    && Mathf.Abs(marker.gameplayX - point.x) <= 0.001f
                    && Mathf.Abs(marker.gameplayY - point.y) <= 0.001f
                    && string.Equals(marker.canonicalContentHash, binding.contentHash, StringComparison.Ordinal));
            }

            if (!Match("DEPLOY_MAIN", BreakthroughMarkerKind.DeploymentZone,
                    binding.deploymentZones.DEPLOY_MAIN.center)
                || !Match("DEPLOY_FLANK", BreakthroughMarkerKind.DeploymentZone,
                    binding.deploymentZones.DEPLOY_FLANK.center)
                || !Match("TOWER_01", BreakthroughMarkerKind.Structure,
                    binding.structures.TOWER_01.center)
                || !Match("CORE_01", BreakthroughMarkerKind.Structure,
                    binding.structures.CORE_01.center)
                || !Match("GARRISON_FRONT", BreakthroughMarkerKind.DefenderAnchor,
                    binding.defenderAnchors.GARRISON_FRONT)
                || !Match("GARRISON_CORE", BreakthroughMarkerKind.DefenderAnchor,
                    binding.defenderAnchors.GARRISON_CORE)
                || !Match("RESERVE_ANCHOR", BreakthroughMarkerKind.DefenderAnchor,
                    binding.defenderAnchors.RESERVE_ANCHOR)) return false;
            for (int index = 0; index < binding.approaches.MAIN_APPROACH.Length; index++)
                if (!Match("MAIN_APPROACH", BreakthroughMarkerKind.ApproachWaypoint,
                        binding.approaches.MAIN_APPROACH[index], index)) return false;
            for (int index = 0; index < binding.approaches.FLANK_APPROACH.Length; index++)
                if (!Match("FLANK_APPROACH", BreakthroughMarkerKind.ApproachWaypoint,
                        binding.approaches.FLANK_APPROACH[index], index)) return false;
            foreach (BreakthroughStructureDto structure in binding.structures.All())
                for (int index = 0; index < structure.attackStations.Length; index++)
                    if (!Match(structure.id + "_ATTACK_STATION", BreakthroughMarkerKind.AttackStation,
                            structure.attackStations[index], index)) return false;
            return true;
        }

        private static void WriteMarkerExport(
            string path,
            BreakthroughMapBindingDefinition binding,
            IEnumerable<BreakthroughSceneMarker> markers)
        {
            MarkerRecord[] records = markers
                .Where(marker => marker != null)
                .OrderBy(marker => marker.kind)
                .ThenBy(marker => marker.bindingId, StringComparer.Ordinal)
                .ThenBy(marker => marker.sequence)
                .Select(marker => new MarkerRecord
                {
                    kind = marker.kind.ToString(),
                    id = marker.bindingId,
                    sequence = marker.sequence,
                    gameplayX = marker.gameplayX,
                    gameplayY = marker.gameplayY,
                    gameplayRadius = marker.gameplayRadius,
                    worldX = marker.transform.position.x,
                    worldY = marker.transform.position.y,
                    worldZ = marker.transform.position.z,
                    sourceHierarchyPath = marker.sourceHierarchyPath
                }).ToArray();
            var export = new MarkerExport
            {
                modeId = binding.modeId,
                mapId = binding.mapId,
                layoutId = binding.layoutId,
                mapLayoutVersion = binding.mapLayoutVersion,
                contentHash = binding.contentHash,
                markers = records
            };
            File.WriteAllText(path, JsonUtility.ToJson(export, true), new UTF8Encoding(false));
        }

        private static string CaptureAnnotation(
            Camera camera,
            GameObject annotationRoot,
            string evidence,
            BreakthroughMapBindingDefinition binding,
            NO328GroundSurfaceRaycaster ground)
        {
            string path = Path.Combine(evidence, "01_NO328_BREAKTHROUGH_MAP_ANNOTATED.png");
            annotationRoot.SetActive(true);
            RenderTexture target = RenderTexture.GetTemporary(1280, 720, 24, RenderTextureFormat.ARGB32);
            RenderTexture previousTarget = camera.targetTexture;
            RenderTexture previousActive = RenderTexture.active;
            Vector3 previousPosition = camera.transform.position;
            float previousSize = camera.orthographicSize;
            FrameAnnotationOverview(camera, binding, ground);
            camera.targetTexture = target;
            RenderTexture.active = target;
            camera.Render();
            Texture2D texture = new Texture2D(1280, 720, TextureFormat.RGB24, false);
            texture.ReadPixels(new Rect(0f, 0f, 1280f, 720f), 0, 0);
            texture.Apply();
            File.WriteAllBytes(path, texture.EncodeToPNG());
            UnityEngine.Object.DestroyImmediate(texture);
            camera.targetTexture = previousTarget;
            camera.transform.position = previousPosition;
            camera.orthographicSize = previousSize;
            RenderTexture.active = previousActive;
            RenderTexture.ReleaseTemporary(target);
            annotationRoot.SetActive(false);
            return path;
        }

        private static void FrameAnnotationOverview(
            Camera camera,
            BreakthroughMapBindingDefinition binding,
            NO328GroundSurfaceRaycaster ground)
        {
            CalculateAnnotationOverview(camera, binding, ground,
                out Vector3 position,
                out float orthographicSize);
            camera.transform.position = position;
            camera.orthographicSize = orthographicSize;
        }

        private static void CalculateAnnotationOverview(
            Camera camera,
            BreakthroughMapBindingDefinition binding,
            NO328GroundSurfaceRaycaster ground,
            out Vector3 position,
            out float orthographicSize)
        {
            BreakthroughPoint2Dto[] playable = ReadBaseNavigation().groundNavigation.playableArea
                .Select(ToBreakthroughPoint)
                .ToArray();
            Vector3[] world = playable.Select(point => MapWorld(binding, point, ground)).ToArray();
            Vector3 focus = new Vector3(
                world.Average(point => point.x),
                world.Average(point => point.y),
                world.Average(point => point.z));
            position = focus - camera.transform.forward * 120f;
            Quaternion inverse = Quaternion.Inverse(camera.transform.rotation);
            float halfHeight = 1f;
            const float aspect = 1280f / 720f;
            foreach (Vector3 point in world)
            {
                Vector3 view = inverse * (point - focus);
                halfHeight = Mathf.Max(halfHeight, Mathf.Abs(view.y));
                halfHeight = Mathf.Max(halfHeight, Mathf.Abs(view.x) / aspect);
            }
            orthographicSize = halfHeight * 1.12f;
        }

        private static void WritePointerCalibration(
            string path,
            Camera camera,
            BreakthroughMapBindingDefinition binding,
            BreakthroughMapCoordinateAdapter coordinates,
            NO328GroundSurfaceRaycaster ground)
        {
            RenderTexture target = RenderTexture.GetTemporary(1280, 720, 16);
            RenderTexture previous = camera.targetTexture;
            camera.targetTexture = target;
            var points = new[]
            {
                new { Id = "DEPLOY_MAIN", Point = binding.deploymentZones.DEPLOY_MAIN.center },
                // These are the same deterministic legal positions used by the
                // headless diagnostics.  Project them after real ground-height
                // sampling instead of approximating their screen pixels with a
                // flat affine transform: the authored road has enough height
                // variation for that approximation to miss the legal zone.
                new { Id = "DEPLOY_MAIN_EAST", Point = new BreakthroughPoint2Dto { x = 530.8f, y = 198.2f } },
                new { Id = "DEPLOY_MAIN_NORTH_EAST", Point = new BreakthroughPoint2Dto { x = 515.8f, y = 224.181f } },
                new { Id = "DEPLOY_MAIN_NORTH_WEST", Point = new BreakthroughPoint2Dto { x = 485.8f, y = 224.181f } },
                new { Id = "DEPLOY_MAIN_WEST", Point = new BreakthroughPoint2Dto { x = 470.8f, y = 198.2f } },
                new { Id = "DEPLOY_MAIN_SOUTH_WEST", Point = new BreakthroughPoint2Dto { x = 485.8f, y = 172.219f } },
                new { Id = "DEPLOY_FLANK", Point = binding.deploymentZones.DEPLOY_FLANK.center },
                new { Id = "DEPLOY_FLANK_EAST", Point = new BreakthroughPoint2Dto { x = 219.1f, y = 611.9f } },
                new { Id = "DEPLOY_FLANK_NORTH_EAST", Point = new BreakthroughPoint2Dto { x = 204.1f, y = 637.881f } },
                new { Id = "TOWER_01", Point = binding.structures.TOWER_01.center },
                new { Id = "CORE_01", Point = binding.structures.CORE_01.center }
            }.Select(value =>
            {
                Vector3 screen = camera.WorldToScreenPoint(MapWorld(binding, value.Point, ground));
                return new PointerPoint
                {
                    id = value.Id,
                    screenX = screen.x,
                    screenYBottomOrigin = screen.y,
                    clientX = screen.x,
                    clientYTopOrigin = 720f - screen.y,
                    insideViewport = screen.z > 0f && screen.x >= 0f && screen.x <= 1280f
                        && screen.y >= 0f && screen.y <= 720f,
                    // Top bar is client y=0..80 and bottom bar is y=574..720.
                    // HUD_MESSAGE text is explicitly raycastTarget=false.
                    clearOfInteractiveHud = screen.z > 0f
                        && screen.x >= 0f && screen.x <= 1280f
                        && 720f - screen.y > 80f
                        && 720f - screen.y < 574f
                };
            }).ToArray();
            camera.targetTexture = previous;
            RenderTexture.ReleaseTemporary(target);
            UiRectRecord[] ui =
            {
                Ui("BTN_ROLE_INFANTRY", 20, 614, 100, 92),
                Ui("BTN_ROLE_SPEARMAN", 132, 614, 100, 92),
                Ui("BTN_ROLE_ARCHER", 244, 614, 100, 92),
                Ui("BTN_ROLE_SHIELD", 356, 614, 100, 92),
                Ui("BTN_START_ATTACK", 500, 624, 174, 70),
                Ui("BTN_CANCEL", 690, 624, 110, 70),
                Ui("BTN_RALLY", 816, 618, 150, 84),
                Ui("BTN_MORE", 980, 618, 88, 84),
                Ui("BTN_RESTART", 1080, 662, 174, 40),
                Ui("BTN_RETURN_HOME", 1080, 614, 84, 40),
                Ui("BTN_OVERVIEW", 1170, 614, 84, 40)
            };
            var calibration = new PointerCalibration { worldPoints = points, uiRects = ui };
            File.WriteAllText(path, JsonUtility.ToJson(calibration, true), new UTF8Encoding(false));
        }

        private static UiRectRecord Ui(string id, float left, float top, float width, float height)
        {
            return new UiRectRecord
            {
                id = id,
                clientLeft = left,
                clientTop = top,
                width = width,
                height = height,
                centerX = left + width * 0.5f,
                centerY = top + height * 0.5f
            };
        }

        private static void ValidateAssets()
        {
            string[] required =
            {
                SourceProductionScene, OriginalTarboScene, BaseNavigationAsset, FontPath, AnnulusPath,
                InfantryPrefab, SpearmanPrefab, ArcherPrefab, ShieldPrefab, CoreCommandBuildingPrefab,
                CoreCommandBuildingUrpMaterial
            };
            foreach (string path in required)
                if (AssetDatabase.LoadAssetAtPath<UnityEngine.Object>(path) == null)
                    throw new FileNotFoundException("Required breakthrough asset is missing: " + path);
            if (!File.Exists(CanonicalAbsolute()))
                throw new FileNotFoundException("Canonical breakthrough binding is missing: " + CanonicalAbsolute());
        }

        private static void ValidateBinding(BreakthroughMapBindingDefinition binding)
        {
            if (binding == null || binding.schemaVersion != 1
                || binding.modeId != "NO328_BREAKTHROUGH_PROTOTYPE_V0"
                || binding.layoutId != "NO328_BREAKTHROUGH_PROTOTYPE_V0")
                throw new InvalidDataException("Breakthrough canonical identity is invalid.");
            if (!string.Equals(binding.sceneBinding.scenePath, OutputScene, StringComparison.Ordinal))
                throw new InvalidDataException("sceneBinding.scenePath must match the generated scene path.");
            BreakthroughPoint2Dto[] core = binding.structures.CORE_01.attackStations;
            if (core.Length != 3
                || !Near(core[0], 390f, 530f)
                || !Near(core[1], 390f, 545f)
                || !Near(core[2], 390f, 560f))
                throw new InvalidDataException("CORE_01 must retain the three truthful west-frontage stations.");
        }

        private static void CopyCanonicalMirror()
        {
            string destination = AssetAbsolute(StreamingAsset);
            Directory.CreateDirectory(Path.GetDirectoryName(destination));
            File.Copy(CanonicalAbsolute(), destination, true);
            AssetDatabase.ImportAsset(StreamingAsset, ImportAssetOptions.ForceSynchronousImport);
            if (!CanonicalBytesEqual())
                throw new InvalidDataException("StreamingAssets breakthrough binding is not byte-identical.");
        }

        private static void LoadPresentationAssets()
        {
            font = Load<Font>(FontPath);
            annulus = Load<Mesh>(AnnulusPath);
            deployMaterial = Material("MAT_BREAKTHROUGH_DEPLOY", new Color(0.06f, 0.72f, 1f, 0.72f), true);
            deployFillMaterial = Material("MAT_BREAKTHROUGH_DEPLOY_FILL", new Color(0.05f, 0.64f, 1f, 0.25f), true);
            deployBlockedMaterial = Material("MAT_BREAKTHROUGH_DEPLOY_BLOCKED", new Color(1f, 0.16f, 0.06f, 0.96f), true);
            towerMaterial = Material("MAT_BREAKTHROUGH_TOWER", new Color(1f, 0.34f, 0.12f, 0.84f), true);
            coreMaterial = Material("MAT_BREAKTHROUGH_CORE", new Color(0.9f, 0.12f, 0.18f, 0.84f), true);
            annotationMainMaterial = Material("MAT_BREAKTHROUGH_MAIN_PATH", new Color(0.12f, 0.82f, 1f, 0.95f), false);
            annotationFlankMaterial = Material("MAT_BREAKTHROUGH_FLANK_PATH", new Color(0.72f, 0.34f, 1f, 0.95f), false);
            annotationNeutralMaterial = Material("MAT_BREAKTHROUGH_MARKER", new Color(1f, 0.82f, 0.18f, 0.95f), false);
            annotationBoundaryMaterial = Material("MAT_BREAKTHROUGH_PLAYABLE_BOUNDARY", new Color(0.16f, 1f, 0.42f, 0.98f), false);
            annotationLosMaterial = Material("MAT_BREAKTHROUGH_LOS_BLOCKER", new Color(1f, 0.18f, 0.1f, 0.98f), false);
            annotationCameraMaterial = Material("MAT_BREAKTHROUGH_CAMERA_COVERAGE", new Color(1f, 1f, 1f, 0.98f), false);
            annotationDefenderMaterial = Material("MAT_BREAKTHROUGH_DEFENDER_START", new Color(1f, 0.44f, 0.18f, 0.98f), false);
        }

        private static Material Material(string name, Color color, bool transparent)
        {
            string path = MaterialRoot + "/" + name + ".mat";
            Material existing = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (existing != null) return existing;
            Shader shader = Shader.Find(transparent
                ? "Universal Render Pipeline/Unlit"
                : "Universal Render Pipeline/Unlit");
            if (shader == null) throw new InvalidOperationException("URP Unlit shader unavailable.");
            var material = new Material(shader) { name = name, enableInstancing = true };
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", color);
            if (material.HasProperty("_Color")) material.SetColor("_Color", color);
            if (transparent)
            {
                material.SetFloat("_Surface", 1f);
                material.SetFloat("_Blend", 0f);
                material.SetOverrideTag("RenderType", "Transparent");
                material.renderQueue = (int)RenderQueue.Transparent;
            }
            AssetDatabase.CreateAsset(material, path);
            return material;
        }

        private static Renderer Ring(Transform parent, string name, float radius, Material material)
        {
            GameObject go = new GameObject(name, typeof(MeshFilter), typeof(MeshRenderer));
            go.transform.SetParent(parent, false);
            go.transform.localPosition = new Vector3(0f, 0.08f, 0f);
            go.transform.localScale = new Vector3(radius, 1f, radius);
            go.GetComponent<MeshFilter>().sharedMesh = annulus;
            MeshRenderer renderer = go.GetComponent<MeshRenderer>();
            renderer.sharedMaterial = material;
            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.receiveShadows = false;
            return renderer;
        }

        private static Renderer FilledDisc(
            Transform parent,
            string name,
            float radius,
            Material material)
        {
            GameObject go = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            go.name = name;
            go.transform.SetParent(parent, false);
            go.transform.localPosition = new Vector3(0f, 0.045f, 0f);
            // Unity's cylinder has radius 0.5 and height 2. A very shallow disc
            // reads through grass without becoming a gameplay obstacle.
            go.transform.localScale = new Vector3(radius * 2f, 0.018f, radius * 2f);
            UnityEngine.Object.DestroyImmediate(go.GetComponent<Collider>());
            Renderer renderer = go.GetComponent<Renderer>();
            renderer.sharedMaterial = material;
            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.receiveShadows = false;
            return renderer;
        }

        private static TextMesh WorldLabel(Transform parent, string value, Vector3 localPosition)
        {
            GameObject go = new GameObject("World Label - " + value, typeof(TextMesh));
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPosition;
            TextMesh text = go.GetComponent<TextMesh>();
            text.text = value;
            text.anchor = TextAnchor.LowerCenter;
            text.alignment = TextAlignment.Center;
            text.characterSize = 0.075f;
            text.fontSize = 42;
            text.color = Color.white;
            text.font = font;
            MeshRenderer renderer = text.GetComponent<MeshRenderer>();
            if (renderer != null) renderer.sharedMaterial = font.material;
            return text;
        }

        private static Transform HealthBar(Transform parent, Material material)
        {
            GameObject back = GameObject.CreatePrimitive(PrimitiveType.Cube);
            back.name = "Structure Health Back";
            back.transform.SetParent(parent, false);
            back.transform.localPosition = new Vector3(0f, 4.2f, 0f);
            back.transform.localScale = new Vector3(4.2f, 0.28f, 0.18f);
            UnityEngine.Object.DestroyImmediate(back.GetComponent<Collider>());
            Material backMaterial = Material("MAT_BREAKTHROUGH_HP_BACK", new Color(0.03f, 0.03f, 0.04f, 1f), false);
            back.GetComponent<Renderer>().sharedMaterial = backMaterial;
            GameObject fill = GameObject.CreatePrimitive(PrimitiveType.Cube);
            fill.name = "Structure Health Fill";
            fill.transform.SetParent(back.transform, false);
            fill.transform.localPosition = new Vector3(0f, 0f, -0.56f);
            fill.transform.localScale = new Vector3(0.94f, 0.62f, 0.5f);
            UnityEngine.Object.DestroyImmediate(fill.GetComponent<Collider>());
            fill.GetComponent<Renderer>().sharedMaterial = material;
            return fill.transform;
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
            // Only Button/Image components are interactive. Decorative and label
            // text must never make EventSystem report a world click as UI.
            text.raycastTarget = false;
            return text;
        }

        private static Button Button(
            Transform parent,
            string name,
            Rect rect,
            out Text label)
        {
            GameObject go = new GameObject(name, typeof(RectTransform), typeof(Image), typeof(Button));
            go.transform.SetParent(parent, false);
            RectTransform rt = go.GetComponent<RectTransform>();
            SetRect(rt, rect.x, rect.y, rect.width, rect.height);
            Image image = go.GetComponent<Image>();
            image.color = new Color(0.09f, 0.18f, 0.27f, 0.96f);
            Button button = go.GetComponent<Button>();
            ColorBlock colors = button.colors;
            colors.normalColor = image.color;
            colors.highlightedColor = new Color(0.12f, 0.42f, 0.58f, 1f);
            colors.pressedColor = new Color(0.08f, 0.7f, 0.9f, 1f);
            colors.selectedColor = colors.highlightedColor;
            button.colors = colors;
            label = Label(go.transform, name + "_TEXT", name, 19, TextAnchor.MiddleCenter,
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
            var child = new GameObject(name);
            child.transform.SetParent(parent, false);
            return child;
        }

        private static BreakthroughPoint2Dto BattleFrontageCentroid(
            BreakthroughMapBindingDefinition binding)
        {
            BreakthroughPoint2Dto[] points =
            {
                binding.deploymentZones.DEPLOY_MAIN.center,
                binding.deploymentZones.DEPLOY_FLANK.center,
                binding.structures.TOWER_01.center,
                binding.structures.CORE_01.center
            };
            return new BreakthroughPoint2Dto
            {
                x = points.Average(value => value.x),
                y = points.Average(value => value.y)
            };
        }

        private static Vector3 MapWorld(
            BreakthroughMapBindingDefinition binding,
            BreakthroughPoint2Dto point,
            NO328GroundSurfaceRaycaster ground)
        {
            BreakthroughCoordinateMappingDto map = binding.coordinateMapping;
            Vector3 origin = new Vector3(map.worldOrigin.x, map.worldOrigin.y, map.worldOrigin.z);
            Vector3 xAxis = new Vector3(map.gameXWorldAxis.x, map.gameXWorldAxis.y, map.gameXWorldAxis.z);
            Vector3 yAxis = new Vector3(map.gameYWorldAxis.x, map.gameYWorldAxis.y, map.gameYWorldAxis.z);
            Vector3 world = origin
                + xAxis * ((point.x - map.gameplayOrigin.x) * map.worldUnitsPerGameplayUnit)
                + yAxis * ((point.y - map.gameplayOrigin.y) * map.worldUnitsPerGameplayUnit);
            if (ground != null && ground.TrySampleHeight(world, out float height, out _)) world.y = height;
            return world;
        }

        private static Bounds GameplayBounds(
            BreakthroughMapBindingDefinition binding,
            BreakthroughPoint2Dto[] points,
            NO328GroundSurfaceRaycaster ground)
        {
            Vector3 first = MapWorld(binding, points[0], ground);
            Bounds bounds = new Bounds(first, Vector3.zero);
            foreach (BreakthroughPoint2Dto point in points) bounds.Encapsulate(MapWorld(binding, point, ground));
            return bounds;
        }

        private static Bounds BoundsOf(Renderer[] renderers)
        {
            bool has = false;
            Bounds bounds = new Bounds();
            foreach (Renderer renderer in renderers)
            {
                if (renderer == null) continue;
                if (!has) { bounds = renderer.bounds; has = true; }
                else bounds.Encapsulate(renderer.bounds);
            }
            return bounds;
        }

        private static Transform RequireTransform(Scene scene, string path)
        {
            Transform value = FindTransform(scene, path);
            if (value == null) throw new InvalidDataException("Scene path does not resolve: " + path);
            return value;
        }

        private static Transform FindTransform(Scene scene, string path)
        {
            if (string.IsNullOrWhiteSpace(path)) return null;
            string[] segments = path.Split('/');
            GameObject root = scene.GetRootGameObjects()
                .FirstOrDefault(value => string.Equals(value.name, segments[0], StringComparison.Ordinal));
            if (root == null) return null;
            Transform cursor = root.transform;
            for (int index = 1; index < segments.Length; index++)
            {
                cursor = cursor.Find(segments[index]);
                if (cursor == null) return null;
            }
            return cursor;
        }

        private static SidecarBundleInfo ValidateSidecarBundle()
        {
            string source = Path.Combine(
                RepositoryRoot(),
                SidecarRelative.Replace('/', Path.DirectorySeparatorChar));
            if (!File.Exists(source))
                throw new FileNotFoundException("Build the breakthrough sidecar before Windows packaging: " + source);
            string sourceMap = source + ".map";
            if (!File.Exists(sourceMap))
                throw new FileNotFoundException("Breakthrough sidecar source map is required for freshness validation: "
                    + sourceMap);

            SourceMapDocument map = JsonUtility.FromJson<SourceMapDocument>(
                File.ReadAllText(sourceMap, Encoding.UTF8));
            if (map == null || map.sources == null || map.sources.Length == 0)
                throw new InvalidDataException("Breakthrough sidecar source map has no input sources.");

            var inputs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            string sourceMapDirectory = Path.GetDirectoryName(sourceMap);
            foreach (string relative in map.sources)
            {
                if (string.IsNullOrWhiteSpace(relative)) continue;
                inputs.Add(Path.GetFullPath(Path.Combine(
                    sourceMapDirectory ?? RepositoryRoot(),
                    relative.Replace('/', Path.DirectorySeparatorChar))));
            }
            inputs.Add(Path.Combine(RepositoryRoot(), "tools", "no328-breakthrough-gameplay-host.ts"));
            inputs.Add(Path.Combine(
                RepositoryRoot(), "src", "game", "breakthrough", "BreakthroughBuildIdentity.ts"));
            inputs.Add(Path.Combine(
                RepositoryRoot(), "config", "rules", "NO328_BREAKTHROUGH_DEV_TEST_CONFIG_B0.json"));
            inputs.Add(CanonicalAbsolute());

            DateTime bundleTime = File.GetLastWriteTimeUtc(source);
            foreach (string input in inputs)
            {
                if (!File.Exists(input))
                    throw new FileNotFoundException("Breakthrough bundle input listed by its source map is missing: "
                        + input);
                if (File.GetLastWriteTimeUtc(input) > bundleTime)
                    throw new InvalidDataException("Breakthrough sidecar is stale; rebuild it after input: " + input);
            }

            string bundleText = File.ReadAllText(source, Encoding.UTF8);
            string[] requiredIdentityLiterals =
            {
                RulesConfigId,
                RulesConfigVersion,
                RulesBuildId,
                BundleId,
                "EXPECTED_VALUES_VALIDATED"
            };
            foreach (string literal in requiredIdentityLiterals)
                if (bundleText.IndexOf(literal, StringComparison.Ordinal) < 0)
                    throw new InvalidDataException(
                        "Breakthrough sidecar does not contain frozen identity literal: " + literal);

            string fileSha256 = Sha256(source);
            return new SidecarBundleInfo
            {
                sourcePath = source,
                sourceMapPath = sourceMap,
                fileSha256 = fileSha256,
                bundleHash = "sha256:" + fileSha256,
                freshnessValidated = true
            };
        }

        private static string BundleSidecar(string output, SidecarBundleInfo info)
        {
            if (info == null || !info.freshnessValidated)
                throw new InvalidDataException("Breakthrough sidecar freshness was not validated.");
            string directory = Path.Combine(output, "GameplayBridge");
            Directory.CreateDirectory(directory);
            string destination = Path.Combine(directory, "no328-breakthrough-gameplay-host.mjs");
            File.Copy(info.sourcePath, destination, true);
            File.Copy(info.sourceMapPath, destination + ".map", true);
            if (!string.Equals(Sha256(destination), info.fileSha256, StringComparison.Ordinal))
                throw new InvalidDataException("Packaged breakthrough sidecar bytes differ from validated source.");
            return destination;
        }

        private static string WriteLauncher(string output)
        {
            Directory.CreateDirectory(Path.Combine(output, "Evidence"));
            string path = Path.Combine(output, "Start_StrategyDefense_CORE_VISIBLE_STATION_LIVENESS_FIX_R5.cmd");
            File.WriteAllText(path,
                "@echo off\r\n"
                + "cd /d \"%~dp0\"\r\n"
                + "start \"Strategy Defense Core Visible Station Liveness Fix R5\" \"StrategyDefenseNO328R5.exe\""
                + " -screen-width 1280 -screen-height 720 -screen-fullscreen 0"
                + " -g45EvidenceDir \"%~dp0Evidence\"\r\n",
                new UTF8Encoding(false));
            return path;
        }

        private static BreakthroughMapBindingDefinition ReadCanonical()
        {
            return JsonUtility.FromJson<BreakthroughMapBindingDefinition>(
                File.ReadAllText(CanonicalAbsolute(), Encoding.UTF8));
        }

        private static bool CanonicalBytesEqual()
        {
            return File.ReadAllBytes(CanonicalAbsolute())
                .SequenceEqual(File.ReadAllBytes(AssetAbsolute(StreamingAsset)));
        }

        private static bool Near(BreakthroughPoint2Dto point, float x, float y)
        {
            return point != null && Mathf.Abs(point.x - x) <= 0.001f && Mathf.Abs(point.y - y) <= 0.001f;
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
            Directory.CreateDirectory(EvidenceAbsolute());
            AssetDatabase.Refresh();
        }

        private static string CanonicalAbsolute()
        {
            return Path.Combine(RepositoryRoot(), CanonicalRelative.Replace('/', Path.DirectorySeparatorChar));
        }

        private static string EvidenceAbsolute()
        {
            return Path.Combine(ProjectRoot(), EvidenceFolder.Replace('/', Path.DirectorySeparatorChar));
        }

        private static string AssetAbsolute(string assetPath)
        {
            return Path.Combine(ProjectRoot(), assetPath.Replace('/', Path.DirectorySeparatorChar));
        }

        private static string ProjectRoot()
        {
            return Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
        }

        private static string RepositoryRoot()
        {
            return Path.GetFullPath(Path.Combine(ProjectRoot(), ".."));
        }

        private static string Sha256(string path)
        {
            using (SHA256 sha = SHA256.Create())
            using (FileStream stream = File.OpenRead(path))
                return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", string.Empty).ToLowerInvariant();
        }
    }
}
