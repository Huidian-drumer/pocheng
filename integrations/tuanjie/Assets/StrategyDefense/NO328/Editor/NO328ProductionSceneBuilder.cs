using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using StrategyDefense.G45;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.SceneManagement;
using Debug = UnityEngine.Debug;

namespace StrategyDefense.NO328.Editor
{
    /// <summary>
    /// Non-destructively turns the authored NO328 Rush_River scene into the
    /// Strategy Defense production presentation scene. Gameplay remains in the
    /// TypeScript simulation. The scene owns only art, input projection and
    /// read-only presenters.
    /// </summary>
    public static class NO328ProductionSceneBuilder
    {
        public const string SourceScenePath =
            "Assets/TARBO-TowerDefensePack/Demo/Tarbo Rush_River.unity";
        public const string ProductionScenePath =
            "Assets/StrategyDefense/NO328/Generated/Scenes/MAP01_FRONTIER_VILLAGE_NO328_PRODUCTION.unity";

        private const string GeneratedRoot = "Assets/StrategyDefense/NO328/Generated";
        private const string ScenesRoot = GeneratedRoot + "/Scenes";
        private const string MaterialsRoot = GeneratedRoot + "/Materials";
        private const string MeshesRoot = GeneratedRoot + "/Meshes";
        private const string CharacterRoot =
            "Assets/StrategyDefense/V1Characters/Generated/Prefabs";
        private const string PipelinePath =
            "Assets/StrategyDefense/V1Characters/Generated/Settings/V1_CHARACTER_MOBILE_URP.asset";
        private const string FontPath =
            "Assets/StrategyDefense/G45/ThirdParty/NotoSansSC/NotoSansCJKsc-Regular.otf";
        private const string BannerRoot =
            "Assets/ToonyTinyPeople/TT_RTS/TT_RTS_Standard/prefabs/banners";
        private const string CanonicalFileName =
            "MAP01_FRONTIER_VILLAGE_NO328_RUSH_RIVER_V1.json";
        private const string CanonicalRepositoryRelativePath =
            "config/maps/" + CanonicalFileName;
        private const string StreamingAssetPath =
            "Assets/StreamingAssets/config/maps/" + CanonicalFileName;
        private const string CanonicalToolRepositoryRelativePath =
            "tools/map-definition/canonical-map-definition.mjs";
        private const string SceneExportFileName =
            "MAP01_FRONTIER_VILLAGE_NO328_RUSH_RIVER_V1.scene-markers.json";

        private static readonly string[] ObjectiveOrder =
        {
            "COMMAND", "BARRACKS", "WORKSHOP", "GRANARY"
        };

        private static readonly string[] RallyOrder =
        {
            "NORTH_RALLY", "EAST_RALLY", "SOUTH_RALLY", "WEST_RALLY"
        };

        private static readonly Dictionary<string, string> SceneAnchorPaths =
            new Dictionary<string, string>(StringComparer.Ordinal)
            {
                { "COMMAND", "Towers/TB_BuildingPoint (7)" },
                { "BARRACKS", "Towers/TB_BuildingPoint (10)" },
                { "WORKSHOP", "Towers/TB_BuildingPoint (4)" },
                { "GRANARY", "Towers/TB_BuildingPoint (2)" }
            };

        private static readonly Dictionary<string, Material> ConvertedMaterials =
            new Dictionary<string, Material>(StringComparer.Ordinal);

        private static Mesh annulusMesh;
        private static Material objectiveRingMaterial;
        private static Material deploymentRingMaterial;
        private static Material blueBannerMaterial;
        private static Material redBannerMaterial;
        private static Font chineseFont;
        private static int groundLayer;

        [Serializable]
        private sealed class BuildEvidence
        {
            public string task = "V1_NO328_ENVIRONMENT_FIRST_GAMEPLAY_INTEGRATION";
            public string generatedAtUtc;
            public string engineVersion;
            public string sourceScene;
            public string productionScene;
            public string canonicalSource;
            public string canonicalMirror;
            public string sceneMarkerManifest;
            public string canonicalContentHash;
            public string rootCanonicalFileSha256;
            public string streamingMirrorFileSha256;
            public bool canonicalBytesIdentical;
            public bool canonicalCliCheckPassed;
            public bool markerRoundTripPassed;
            public string sourceSceneSha256Before;
            public string sourceSceneSha256After;
            public bool sourceSceneUnchanged;
            public int originalRootCount;
            public int environmentRendererCount;
            public int convertedMaterialCount;
            public int groundMeshColliderCount;
            public int disabledAuthorCameraCount;
            public int disabledAuthorAudioListenerCount;
            public int disabledAuthorBehaviourCount;
            public int sceneAnchorCount;
            public int objectiveMarkerCount;
            public int deploymentMarkerCount;
            public int aiMarkerCount;
            public int cameraMarkerCount;
            public int navigationMarkerCount;
            public int objectivePresenterCount;
            public int deploymentPresenterCount;
            public string groundLayerName;
            public int groundLayerIndex;
            public string renderPipeline;
            public string editorBaselineScreenshot;
            public string[] generatedCharacterPrefabBindings;
            public string result;
            public string notes;
        }

        [Serializable]
        private sealed class WindowsBuildEvidence
        {
            public string task = "V1_NO328_ENVIRONMENT_FIRST_GAMEPLAY_INTEGRATION";
            public string generatedAtUtc;
            public string engineVersion;
            public string scene;
            public string executable;
            public string result;
            public double buildSeconds;
            public long buildReportBytes;
            public long outputDirectoryBytes;
            public int outputFileCount;
            public int errors;
            public int warnings;
            public bool bridgeBundled;
            public string bridgeBundle;
            public string launcher;
            public string acceptanceLauncher;
            public string canonicalContentHash;
            public bool canonicalMirrorByteIdentical;
        }

        private sealed class BuildContext
        {
            public Scene scene;
            public GameObject environmentRoot;
            public GameObject productionRoot;
            public NO328MapGameplayDefinition definition;
            public readonly List<NO328SceneMarker> sceneAnchors = new List<NO328SceneMarker>();
            public readonly List<NO328SceneMarker> objectiveMarkers = new List<NO328SceneMarker>();
            public readonly List<NO328SceneMarker> deploymentMarkers = new List<NO328SceneMarker>();
            public readonly List<NO328SceneMarker> aiMarkers = new List<NO328SceneMarker>();
            public readonly List<NO328SceneMarker> cameraMarkers = new List<NO328SceneMarker>();
            public readonly List<NO328SceneMarker> navigationMarkers = new List<NO328SceneMarker>();
            public G45ObjectivePresenter[] objectivePresenters;
            public G45DeploymentZonePresenter[] deploymentPresenters;
            public NO328ProductionSceneManifest manifest;
            public Camera camera;
            public NO328MapGameplayDefinitionLoader loader;
            public NO328MapCoordinateAdapter coordinates;
            public NO328GroundSurfaceRaycaster groundSurface;
            public G45GameplayBridgeClient bridge;
            public G45PresentationController presentation;
            public G45ChineseHud hud;
            public G45CameraController cameraController;
            public G45RuntimeEvidence runtimeEvidence;
            public int originalRootCount;
            public int rendererCount;
            public int colliderCount;
            public int disabledCameras;
            public int disabledAudioListeners;
            public int disabledBehaviours;
        }

        [MenuItem("Strategy Defense/NO328/Build Rush River Production Scene")]
        public static void BuildFromMenu()
        {
            BuildProductionScene();
        }

        // -executeMethod StrategyDefense.NO328.Editor.NO328ProductionSceneBuilder.BuildBatch
        public static void BuildBatch()
        {
            try
            {
                BuildProductionScene();
                EditorApplication.Exit(0);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                try
                {
                    Directory.CreateDirectory(EvidenceDirectory());
                    File.WriteAllText(
                        Path.Combine(EvidenceDirectory(), "production-build-failure.txt"),
                        exception + "\n",
                        new UTF8Encoding(false));
                }
                catch
                {
                    // Preserve the original build failure when evidence I/O also fails.
                }
                EditorApplication.Exit(2);
            }
        }

        [MenuItem("Strategy Defense/NO328/Build Rush River Windows Player")]
        public static void BuildWindowsFromMenu()
        {
            BuildWindowsPlayer();
        }

        // -executeMethod StrategyDefense.NO328.Editor.NO328ProductionSceneBuilder.BuildWindowsBatch
        public static void BuildWindowsBatch()
        {
            try
            {
                BuildWindowsPlayer();
                EditorApplication.Exit(0);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                try
                {
                    string directory = Path.Combine(ProjectRoot(), "Builds", "NO328Windows");
                    Directory.CreateDirectory(directory);
                    File.WriteAllText(Path.Combine(directory, "NO328_WINDOWS_BUILD_FAILURE.txt"),
                        exception + "\n", new UTF8Encoding(false));
                }
                catch
                {
                    // Preserve the original player build failure.
                }
                EditorApplication.Exit(2);
            }
        }

        [MenuItem("Strategy Defense/NO328/Export MapGameplayDefinition From Scene Markers")]
        public static void ExportMapGameplayDefinitionFromSceneMarkersMenu()
        {
            Scene scene = EditorSceneManager.OpenScene(ProductionScenePath, OpenSceneMode.Single);
            NO328ProductionSceneManifest manifest = UnityEngine.Object.FindObjectOfType<NO328ProductionSceneManifest>();
            if (manifest == null)
                throw new InvalidOperationException("NO328 production manifest is missing from " + scene.path);
            NO328MapGameplayDefinition definition = LoadCanonicalDefinition();
            ExportMapGameplayDefinitionFromSceneMarkers(scene, definition, out string markerManifestPath);
            CopyCanonicalToStreamingAssets();
            Debug.Log("[NO328_MARKER_EXPORT_READY] " + markerManifestPath);
        }

        private static void BuildProductionScene(bool captureEditorBaseline = true)
        {
            Debug.Log("[NO328_BUILD_STAGE] validate-inputs");
            ValidateInputs();
            ConfigureProject();
            string sourceAbsolute = AssetAbsolutePath(SourceScenePath);
            string sourceShaBefore = FileSha256(sourceAbsolute);
            ResetGeneratedAssets();
            CreateGeneratedMaterialsAndMesh();
            Debug.Log("[NO328_BUILD_STAGE] generated-assets-ready");

            if (!AssetDatabase.CopyAsset(SourceScenePath, ProductionScenePath))
                throw new InvalidOperationException("Unable to create the non-destructive production scene copy.");
            AssetDatabase.ImportAsset(ProductionScenePath, ImportAssetOptions.ForceSynchronousImport);

            var context = new BuildContext
            {
                scene = EditorSceneManager.OpenScene(ProductionScenePath, OpenSceneMode.Single),
                definition = LoadCanonicalDefinition()
            };
            GameObject[] originalRoots = context.scene.GetRootGameObjects();
            context.originalRootCount = originalRoots.Length;
            context.productionRoot = new GameObject("MAP01_FRONTIER_VILLAGE_NO328_PRODUCTION");
            context.environmentRoot = new GameObject("NO328 Rush River Environment - Preserved Source Copy");
            context.environmentRoot.transform.SetParent(context.productionRoot.transform, false);
            foreach (GameObject originalRoot in originalRoots)
                originalRoot.transform.SetParent(context.environmentRoot.transform, true);

            Debug.Log("[NO328_BUILD_STAGE] environment-copy-open");
            DisableAuthorRuntime(context);
            ConvertEnvironmentMaterials(context);
            Debug.Log("[NO328_BUILD_STAGE] materials-converted");
            AddGroundSurfaceColliders(context);
            Debug.Log("[NO328_BUILD_STAGE] ground-colliders-ready count=" + context.colliderCount);
            ConfigureLighting(context);
            BuildSceneMarkersAndPresenters(context);
            Debug.Log("[NO328_BUILD_STAGE] markers-presenters-ready");
            BuildCamera(context);
            BuildRuntime(context);
            BuildManifest(context);
            Debug.Log("[NO328_BUILD_STAGE] runtime-bound");

            EditorSceneManager.MarkSceneDirty(context.scene);
            if (!EditorSceneManager.SaveScene(context.scene, ProductionScenePath))
                throw new IOException("Failed to save production scene: " + ProductionScenePath);
            AssetDatabase.SaveAssets();
            Debug.Log("[NO328_BUILD_STAGE] production-scene-saved");

            ExportMapGameplayDefinitionFromSceneMarkers(
                context.scene,
                context.definition,
                out string markerManifestPath);
            Debug.Log("[NO328_BUILD_STAGE] first-canonical-export");
            NO328MapGameplayDefinition canonical = LoadCanonicalDefinition();
            ApplyCanonicalHandshakeToScene(context, canonical);
            EditorSceneManager.MarkSceneDirty(context.scene);
            EditorSceneManager.SaveScene(context.scene, ProductionScenePath);

            // A second export proves the now-saved scene markers are stable and
            // reproduce the same root canonical bytes and content hash.
            ExportMapGameplayDefinitionFromSceneMarkers(
                context.scene,
                canonical,
                out markerManifestPath);
            RunCanonicalCliCheck(markerManifestPath);
            CopyCanonicalToStreamingAssets();
            Debug.Log("[NO328_BUILD_STAGE] canonical-mirror-ready");
            NO328MapGameplayDefinition roundTrip = LoadCanonicalDefinition();
            bool markerRoundTrip = ValidateSceneMarkerRoundTrip(context.scene, roundTrip);
            if (!markerRoundTrip)
                throw new InvalidDataException("Scene marker round-trip did not reproduce the canonical definition.");

            EditorBuildSettings.scenes = new[]
            {
                new EditorBuildSettingsScene(ProductionScenePath, true)
            };
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();

            string screenshot = Path.Combine(EvidenceDirectory(), "NO328ProductionScene.editor-baseline.png");
            if (captureEditorBaseline)
            {
                screenshot = CaptureEditorBaseline(context.camera);
                Debug.Log("[NO328_BUILD_STAGE] editor-baseline-ready");
            }
            else
            {
                // The Windows batch uses -nographics. Calling Camera.Render through URP
                // in that mode can crash Tuanjie before BuildPipeline starts, so reuse
                // the already generated visual baseline and keep the player build path
                // strictly scene/build focused.
                if (!File.Exists(screenshot)) screenshot = string.Empty;
                Debug.Log("[NO328_BUILD_STAGE] editor-baseline-skipped-for-windows-batch");
            }
            string sourceShaAfter = FileSha256(sourceAbsolute);
            if (!string.Equals(sourceShaBefore, sourceShaAfter, StringComparison.Ordinal))
                throw new InvalidDataException("Original Rush_River scene bytes changed during production build.");

            byte[] rootBytes = File.ReadAllBytes(CanonicalRepositoryAbsolutePath());
            byte[] mirrorBytes = File.ReadAllBytes(AssetAbsolutePath(StreamingAssetPath));
            bool bytesEqual = rootBytes.SequenceEqual(mirrorBytes);
            if (!bytesEqual) throw new InvalidDataException("StreamingAssets canonical mirror is not byte-identical.");

            WriteBuildEvidence(context, roundTrip, markerManifestPath, screenshot,
                sourceShaBefore, sourceShaAfter, rootBytes, mirrorBytes, bytesEqual, markerRoundTrip);
            Debug.Log("[NO328_PRODUCTION_SCENE_READY] scene=" + ProductionScenePath
                + " contentHash=" + roundTrip.contentHash
                + " renderers=" + context.rendererCount
                + " groundColliders=" + context.colliderCount);
        }

        private static void BuildWindowsPlayer()
        {
            if (!EditorUserBuildSettings.SwitchActiveBuildTarget(
                    BuildTargetGroup.Standalone,
                    BuildTarget.StandaloneWindows64))
                throw new InvalidOperationException("Unable to switch NO328 production to Windows x86_64.");

            BuildProductionScene(false);
            string outputDirectory = Path.Combine(ProjectRoot(), "Builds", "NO328Windows");
            Directory.CreateDirectory(outputDirectory);
            string executable = Path.Combine(outputDirectory, "StrategyDefenseNO328.exe");
            Stopwatch timer = Stopwatch.StartNew();
            BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { ProductionScenePath },
                locationPathName = executable,
                target = BuildTarget.StandaloneWindows64,
                targetGroup = BuildTargetGroup.Standalone,
                options = BuildOptions.None
            });
            timer.Stop();

            string bridge = BundleGameplayBridge(outputDirectory);
            string launcher = WriteWindowsLauncher(outputDirectory, false);
            string acceptanceLauncher = WriteWindowsLauncher(outputDirectory, true);
            string[] files = Directory.GetFiles(outputDirectory, "*", SearchOption.AllDirectories);
            byte[] rootBytes = File.ReadAllBytes(CanonicalRepositoryAbsolutePath());
            byte[] mirrorBytes = File.ReadAllBytes(AssetAbsolutePath(StreamingAssetPath));
            NO328MapGameplayDefinition canonical = LoadCanonicalDefinition();
            var evidence = new WindowsBuildEvidence
            {
                generatedAtUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                engineVersion = Application.unityVersion,
                scene = ProductionScenePath,
                executable = executable,
                result = report.summary.result.ToString(),
                buildSeconds = timer.Elapsed.TotalSeconds,
                buildReportBytes = (long)report.summary.totalSize,
                outputDirectoryBytes = files.Sum(path => new FileInfo(path).Length),
                outputFileCount = files.Length,
                errors = report.summary.totalErrors,
                warnings = report.summary.totalWarnings,
                bridgeBundled = !string.IsNullOrEmpty(bridge),
                bridgeBundle = string.IsNullOrEmpty(bridge) ? "NOT_AVAILABLE" : bridge,
                launcher = launcher,
                acceptanceLauncher = acceptanceLauncher,
                canonicalContentHash = canonical.contentHash,
                canonicalMirrorByteIdentical = rootBytes.SequenceEqual(mirrorBytes)
            };
            string json = JsonUtility.ToJson(evidence, true) + "\n";
            File.WriteAllText(Path.Combine(outputDirectory, "NO328_WINDOWS_BUILD.json"),
                json, new UTF8Encoding(false));
            Directory.CreateDirectory(EvidenceDirectory());
            File.WriteAllText(Path.Combine(EvidenceDirectory(), "NO328_WINDOWS_BUILD.json"),
                json, new UTF8Encoding(false));
            if (report.summary.result != UnityEditor.Build.Reporting.BuildResult.Succeeded)
                throw new InvalidOperationException("NO328 Windows build failed: "
                    + report.summary.result + "; errors=" + report.summary.totalErrors);
            if (string.IsNullOrEmpty(bridge))
                throw new FileNotFoundException("Gameplay sidecar was not bundled into the Windows build.");
            Debug.Log("[NO328_WINDOWS_BUILD_SUCCESS] " + executable);
        }

        private static void ValidateInputs()
        {
            string[] requiredAssets =
            {
                SourceScenePath,
                PipelinePath,
                FontPath,
                BannerRoot + "/TT_Banner_Red.prefab",
                BannerRoot + "/TT_Banner_Blue_A.prefab",
                CharacterRoot + "/CHAR_Infantry_V1.prefab",
                CharacterRoot + "/CHAR_Spearman_V1.prefab",
                CharacterRoot + "/CHAR_Archer_V1.prefab",
                CharacterRoot + "/CHAR_Shield_V1.prefab"
            };
            foreach (string asset in requiredAssets)
            {
                if (AssetDatabase.LoadMainAssetAtPath(asset) == null)
                    throw new FileNotFoundException("Required NO328 production input is missing.", asset);
            }
            if (!File.Exists(CanonicalRepositoryAbsolutePath()))
                throw new FileNotFoundException("Canonical root map definition is missing.", CanonicalRepositoryAbsolutePath());
            if (!File.Exists(CanonicalToolAbsolutePath()))
                throw new FileNotFoundException("Canonical map definition tool is missing.", CanonicalToolAbsolutePath());
        }

        private static void ConfigureProject()
        {
            RenderPipelineAsset pipeline = AssetDatabase.LoadAssetAtPath<RenderPipelineAsset>(PipelinePath);
            if (pipeline == null) throw new InvalidOperationException("Frozen URP pipeline cannot be loaded.");
            GraphicsSettings.defaultRenderPipeline = pipeline;
            QualitySettings.renderPipeline = pipeline;
            GraphicsSettings.useScriptableRenderPipelineBatching = true;
            QualitySettings.vSyncCount = 0;
            QualitySettings.shadowDistance = 90f;
            QualitySettings.shadowCascades = 2;
            QualitySettings.antiAliasing = 2;
            Application.targetFrameRate = 60;
            PlayerSettings.companyName = "Strategy Defense";
            PlayerSettings.productName = "Strategy Defense - NO328 前线村落";
            PlayerSettings.defaultScreenWidth = 1280;
            PlayerSettings.defaultScreenHeight = 720;
            PlayerSettings.fullScreenMode = FullScreenMode.Windowed;
            PlayerSettings.resizableWindow = true;
            PlayerSettings.runInBackground = true;
            PlayerSettings.insecureHttpOption = InsecureHttpOption.AlwaysAllowed;
            PlayerSettings.colorSpace = ColorSpace.Linear;
        }

        private static void ResetGeneratedAssets()
        {
            if (AssetDatabase.IsValidFolder(GeneratedRoot)) AssetDatabase.DeleteAsset(GeneratedRoot);
            EnsureAssetFolder(GeneratedRoot);
            EnsureAssetFolder(ScenesRoot);
            EnsureAssetFolder(MaterialsRoot);
            EnsureAssetFolder(MeshesRoot);
            ConvertedMaterials.Clear();
            annulusMesh = null;
            groundLayer = EnsureLayer("Ground");
        }

        private static void CreateGeneratedMaterialsAndMesh()
        {
            objectiveRingMaterial = CreateTransparentLitMaterial(
                "MAT_NO328_Objective_Ring", new Color(1f, 0.28f, 0.18f, 0.68f));
            deploymentRingMaterial = CreateTransparentLitMaterial(
                "MAT_NO328_Deployment_Ring", new Color(0.10f, 0.66f, 1f, 0.62f));
            blueBannerMaterial = CreateLitMaterial(
                "MAT_NO328_Banner_Blue", new Color(0.10f, 0.45f, 0.95f), null);
            redBannerMaterial = CreateLitMaterial(
                "MAT_NO328_Banner_Red", new Color(0.80f, 0.10f, 0.08f), null);
            annulusMesh = CreateAnnulusMesh(64, 0.82f, 1f);
            AssetDatabase.CreateAsset(annulusMesh, MeshesRoot + "/MESH_NO328_Annulus.asset");
            chineseFont = AssetDatabase.LoadAssetAtPath<Font>(FontPath);
            if (chineseFont == null) throw new InvalidOperationException("Chinese UI font did not load.");
        }

        private static void DisableAuthorRuntime(BuildContext context)
        {
            foreach (Camera camera in context.environmentRoot.GetComponentsInChildren<Camera>(true))
            {
                if (camera.enabled) context.disabledCameras++;
                camera.enabled = false;
                if (camera.gameObject.CompareTag("MainCamera")) camera.gameObject.tag = "Untagged";
            }
            foreach (AudioListener listener in context.environmentRoot.GetComponentsInChildren<AudioListener>(true))
            {
                if (listener.enabled) context.disabledAudioListeners++;
                listener.enabled = false;
            }
            foreach (MonoBehaviour behaviour in context.environmentRoot.GetComponentsInChildren<MonoBehaviour>(true))
            {
                if (behaviour == null || !behaviour.enabled) continue;
                behaviour.enabled = false;
                context.disabledBehaviours++;
            }
        }

        private static void ConvertEnvironmentMaterials(BuildContext context)
        {
            Renderer[] renderers = context.environmentRoot.GetComponentsInChildren<Renderer>(true);
            context.rendererCount = renderers.Length;
            foreach (Renderer renderer in renderers)
            {
                Material[] source = renderer.sharedMaterials;
                if (source == null || source.Length == 0) continue;
                renderer.sharedMaterials = source.Select(GetOrCreateConvertedMaterial).ToArray();
                renderer.shadowCastingMode = ShadowCastingMode.On;
                renderer.receiveShadows = true;
            }
        }

        private static Material GetOrCreateConvertedMaterial(Material source)
        {
            if (source == null) return CreateLitMaterial("MAT_NO328_Null_Fallback", Color.magenta, null);
            string sourcePath = AssetDatabase.GetAssetPath(source);
            string key = string.IsNullOrEmpty(sourcePath) ? source.name : sourcePath;
            if (ConvertedMaterials.TryGetValue(key, out Material cached)) return cached;

            Color color = Color.white;
            if (source.HasProperty("_Color")) color = source.GetColor("_Color");
            Texture texture = source.HasProperty("_MainTex") ? source.GetTexture("_MainTex") : source.mainTexture;
            string safeName = SafeAssetName(source.name);
            string assetPath = MaterialsRoot + "/MAT_NO328_Converted_" + safeName + ".mat";
            Material converted = CreateLitMaterialAtPath(assetPath, color, texture);
            if (texture != null)
            {
                Vector2 scale = source.mainTextureScale;
                Vector2 offset = source.mainTextureOffset;
                if (converted.HasProperty("_BaseMap"))
                {
                    converted.SetTextureScale("_BaseMap", scale);
                    converted.SetTextureOffset("_BaseMap", offset);
                }
            }
            converted.name = "MAT_NO328_Converted_" + safeName;
            ConvertedMaterials[key] = converted;
            return converted;
        }

        private static void AddGroundSurfaceColliders(BuildContext context)
        {
            Transform groundRoot = context.environmentRoot.transform.Find("Ground");
            Transform structuresRoot = context.environmentRoot.transform.Find("Structures");
            if (groundRoot == null || structuresRoot == null)
                throw new InvalidOperationException("Rush_River Ground or Structures root is missing.");

            var eligible = new List<MeshFilter>();
            eligible.AddRange(groundRoot.GetComponentsInChildren<MeshFilter>(true));
            eligible.AddRange(structuresRoot.GetComponentsInChildren<MeshFilter>(true)
                .Where(filter => IsBridgeSurface(filter.transform)));
            foreach (MeshFilter filter in eligible.Distinct())
            {
                if (filter.sharedMesh == null) continue;
                GameObject target = filter.gameObject;
                target.layer = groundLayer;
                MeshCollider collider = target.GetComponent<MeshCollider>();
                if (collider == null) collider = target.AddComponent<MeshCollider>();
                collider.sharedMesh = filter.sharedMesh;
                collider.convex = false;
                collider.isTrigger = false;
                context.colliderCount++;
                GameObjectUtility.SetStaticEditorFlags(target,
                    GameObjectUtility.GetStaticEditorFlags(target) | StaticEditorFlags.BatchingStatic);
            }
            Physics.SyncTransforms();
        }

        private static bool IsBridgeSurface(Transform transform)
        {
            Transform cursor = transform;
            while (cursor != null)
            {
                if (cursor.name.StartsWith("TB_Str_Bridge", StringComparison.Ordinal)) return true;
                cursor = cursor.parent;
            }
            return false;
        }

        private static void ConfigureLighting(BuildContext context)
        {
            RenderSettings.skybox = null;
            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = new Color(0.68f, 0.80f, 0.88f);
            RenderSettings.ambientEquatorColor = new Color(0.49f, 0.58f, 0.51f);
            RenderSettings.ambientGroundColor = new Color(0.24f, 0.27f, 0.22f);
            RenderSettings.ambientIntensity = 1f;
            RenderSettings.fog = true;
            RenderSettings.fogMode = FogMode.Linear;
            RenderSettings.fogColor = new Color(0.70f, 0.79f, 0.82f);
            // Orthographic camera sits about 125 world units from its target;
            // keep fog light at the battle plane instead of washing out the art.
            RenderSettings.fogStartDistance = 130f;
            RenderSettings.fogEndDistance = 260f;

            Light[] lights = context.environmentRoot.GetComponentsInChildren<Light>(true)
                .Where(item => item.type == LightType.Directional).ToArray();
            if (lights.Length == 0)
            {
                GameObject lightObject = new GameObject("NO328 Unified Daylight", typeof(Light));
                lightObject.transform.SetParent(context.productionRoot.transform, false);
                lights = new[] { lightObject.GetComponent<Light>() };
            }
            Light main = lights[0];
            main.enabled = true;
            main.type = LightType.Directional;
            main.transform.rotation = Quaternion.Euler(48f, -36f, 0f);
            main.color = new Color(1f, 0.95f, 0.84f);
            main.intensity = 1.08f;
            main.shadows = LightShadows.Soft;
            main.shadowStrength = 0.72f;
            RenderSettings.sun = main;
            for (int index = 1; index < lights.Length; index++)
            {
                lights[index].shadows = LightShadows.None;
                lights[index].intensity = Mathf.Min(lights[index].intensity, 0.22f);
            }
        }

        private static void BuildSceneMarkersAndPresenters(BuildContext context)
        {
            GameObject markerRoot = new GameObject("Gameplay Presentation Markers - Scene Export Authority");
            markerRoot.transform.SetParent(context.productionRoot.transform, false);
            GameObject sceneAnchorRoot = CreateChild(markerRoot.transform, "Scene Structure Anchors");
            GameObject objectiveRoot = CreateChild(markerRoot.transform, "Capture Rings - Read-only Snapshot Presentation");
            GameObject deploymentRoot = CreateChild(markerRoot.transform, "Deployment Zones - Read-only Snapshot Presentation");
            GameObject aiRoot = CreateChild(markerRoot.transform, "AI Anchors - Gameplay Coordinates Only");
            GameObject cameraRoot = CreateChild(markerRoot.transform, "Camera Bounds - Gameplay Coordinates Only");
            GameObject navigationRoot = CreateChild(markerRoot.transform, "Navigation Polygons - Scene Audit Export");

            var objectivePresenters = new List<G45ObjectivePresenter>();
            foreach (string id in ObjectiveOrder)
            {
                NO328ObjectiveDefinitionDto definition = context.definition.objectives.Find(id);
                if (definition == null) throw new InvalidDataException("Missing objective " + id);
                string sourcePath = SceneAnchorPaths[id];
                Transform sourceAnchor = context.environmentRoot.transform.Find(sourcePath);
                if (sourceAnchor == null) throw new InvalidOperationException("Source anchor missing: " + sourcePath);

                NO328SceneMarker sceneAnchor = CreateMarker(
                    sceneAnchorRoot.transform,
                    NO328SceneMarkerKind.SceneAnchor,
                    id,
                    definition.position,
                    0f,
                    context.definition,
                    sourcePath,
                    Array.Empty<NO328Point2Dto>());
                sceneAnchor.transform.position = sourceAnchor.position;
                sceneAnchor.generatedWorldPosition = sourceAnchor.position;
                context.sceneAnchors.Add(sceneAnchor);

                NO328SceneMarker capture = CreateMarker(
                    objectiveRoot.transform,
                    NO328SceneMarkerKind.ObjectiveCapture,
                    id,
                    definition.position,
                    definition.radius,
                    context.definition,
                    sourcePath,
                    Array.Empty<NO328Point2Dto>());
                Vector3 captureWorld = SampleGround(MapGameplayToWorldPlanar(context.definition, definition.position));
                capture.transform.position = captureWorld;
                capture.generatedWorldPosition = captureWorld;
                float worldRadius = definition.radius * context.definition.coordinateMapping.worldUnitsPerGameplayUnit;
                Renderer ring = CreateRing(capture.transform, "Capture Ring", worldRadius, objectiveRingMaterial);
                GameObject banner = InstantiateBanner(capture.transform, captureWorld, false);
                TextMesh label = CreateWorldLabel(capture.transform,
                    ObjectiveChineseName(id) + "\n敌方控制", new Vector3(0f, 2.6f, 0f));
                BoxCollider hit = capture.gameObject.AddComponent<BoxCollider>();
                hit.center = new Vector3(0f, 1.2f, 0f);
                hit.size = new Vector3(worldRadius * 1.72f, 2.4f, worldRadius * 1.72f);
                G45ObjectivePresenter presenter = capture.gameObject.AddComponent<G45ObjectivePresenter>();
                presenter.objectiveId = id;
                presenter.ringRenderer = ring;
                presenter.bannerRenderers = banner.GetComponentsInChildren<Renderer>(true);
                presenter.worldLabel = label;
                presenter.hitCollider = hit;
                presenter.chineseFontAsset = chineseFont;
                presenter.blueBannerMaterial = blueBannerMaterial;
                presenter.redBannerMaterial = redBannerMaterial;
                objectivePresenters.Add(presenter);
                context.objectiveMarkers.Add(capture);
            }
            context.objectivePresenters = objectivePresenters.ToArray();

            var deploymentPresenters = new List<G45DeploymentZonePresenter>();
            foreach (string id in RallyOrder)
            {
                NO328RallyDefinitionDto definition = context.definition.rallies.Find(id);
                NO328SceneMarker marker = CreateMarker(
                    deploymentRoot.transform,
                    NO328SceneMarkerKind.DeploymentZone,
                    id,
                    definition.deploymentZone.center,
                    definition.deploymentZone.radius,
                    context.definition,
                    string.Empty,
                    Array.Empty<NO328Point2Dto>());
                Vector3 world = SampleGround(MapGameplayToWorldPlanar(
                    context.definition, definition.deploymentZone.center));
                marker.transform.position = world;
                marker.generatedWorldPosition = world;
                float radius = definition.deploymentZone.radius
                    * context.definition.coordinateMapping.worldUnitsPerGameplayUnit;
                Renderer ring = CreateRing(marker.transform, "Deployment Ring", radius, deploymentRingMaterial);
                TextMesh label = CreateWorldLabel(marker.transform,
                    G45DeploymentZonePresenter.ChineseRally(id), new Vector3(0f, 1.45f, 0f));
                BoxCollider hit = marker.gameObject.AddComponent<BoxCollider>();
                hit.center = new Vector3(0f, 0.20f, 0f);
                hit.size = new Vector3(radius * 1.88f, 0.40f, radius * 1.88f);
                G45DeploymentZonePresenter presenter = marker.gameObject.AddComponent<G45DeploymentZonePresenter>();
                presenter.rallyId = id;
                presenter.ringRenderer = ring;
                presenter.worldLabel = label;
                presenter.hitCollider = hit;
                presenter.chineseFontAsset = chineseFont;
                deploymentPresenters.Add(presenter);
                context.deploymentMarkers.Add(marker);
            }
            context.deploymentPresenters = deploymentPresenters.ToArray();

            BuildAiMarkers(context, aiRoot.transform);
            BuildCameraMarkers(context, cameraRoot.transform);
            BuildNavigationMarkers(context, navigationRoot.transform);
        }

        private static void BuildAiMarkers(BuildContext context, Transform parent)
        {
            NO328GarrisonAnchorsDto anchors = context.definition.defense.garrisonAnchors;
            AddAi(context, parent, "defense.garrisonAnchors.commandShield", anchors.commandShield);
            AddAi(context, parent, "defense.garrisonAnchors.commandArcher", anchors.commandArcher);
            AddAi(context, parent, "defense.garrisonAnchors.barracks", anchors.barracks);
            AddAi(context, parent, "defense.garrisonAnchors.workshop", anchors.workshop);
            AddAi(context, parent, "defense.garrisonAnchors.granary", anchors.granary);
            AddAi(context, parent, "defense.garrisonAnchors.reserveInfantry", anchors.reserveInfantry);
            AddAi(context, parent, "defense.garrisonAnchors.reserveSpearman", anchors.reserveSpearman);
            AddAi(context, parent, "defense.reserveAnchor", context.definition.defense.reserveAnchor);
            AddAi(context, parent, "defense.supplyArea", context.definition.defense.supplyArea.center,
                context.definition.defense.supplyArea.radius);
            for (int index = 0; index < context.definition.defense.reinforcementSpawnPoints.Length; index++)
                AddAi(context, parent, "defense.reinforcementSpawnPoints." + index,
                    context.definition.defense.reinforcementSpawnPoints[index]);
            AddAi(context, parent, "defense.commandDefenseAnchor",
                context.definition.defense.commandDefenseAnchor);
        }

        private static void AddAi(
            BuildContext context,
            Transform parent,
            string id,
            NO328Point2Dto point,
            float radius = 0f)
        {
            NO328SceneMarker marker = CreateMarker(parent, NO328SceneMarkerKind.AIAnchor,
                id, point, radius, context.definition, string.Empty, Array.Empty<NO328Point2Dto>());
            Vector3 world = SampleGround(MapGameplayToWorldPlanar(context.definition, point));
            marker.transform.position = world;
            marker.generatedWorldPosition = world;
            context.aiMarkers.Add(marker);
        }

        private static void BuildCameraMarkers(BuildContext context, Transform parent)
        {
            NO328CameraBoundsDto camera = context.definition.cameraBounds;
            AddCameraMarker(context, parent, "cameraBounds.min", new NO328Point2Dto { x = camera.minX, y = camera.minY });
            AddCameraMarker(context, parent, "cameraBounds.max", new NO328Point2Dto { x = camera.maxX, y = camera.maxY });
            AddCameraMarker(context, parent, "cameraBounds.defaultFocus", camera.defaultFocus);
            AddCameraMarker(context, parent, "cameraBounds.overviewFocus", camera.overviewFocus);
        }

        private static void AddCameraMarker(
            BuildContext context,
            Transform parent,
            string id,
            NO328Point2Dto point)
        {
            NO328SceneMarker marker = CreateMarker(parent, NO328SceneMarkerKind.CameraBound,
                id, point, 0f, context.definition, string.Empty, Array.Empty<NO328Point2Dto>());
            Vector3 world = SampleGround(MapGameplayToWorldPlanar(context.definition, point));
            marker.transform.position = world;
            marker.generatedWorldPosition = world;
            context.cameraMarkers.Add(marker);
        }

        private static void BuildNavigationMarkers(BuildContext context, Transform parent)
        {
            NO328SceneMarker playable = CreateMarker(parent, NO328SceneMarkerKind.PlayableArea,
                "groundNavigation.playableArea", new NO328Point2Dto(), 0f, context.definition,
                string.Empty, context.definition.groundNavigation.playableArea);
            context.navigationMarkers.Add(playable);
            NO328SceneMarker defense = CreateMarker(parent, NO328SceneMarkerKind.VillageDefenseArea,
                "villageDefenseArea", new NO328Point2Dto(), 0f, context.definition,
                string.Empty, context.definition.villageDefenseArea);
            context.navigationMarkers.Add(defense);
            for (int index = 0; index < context.definition.groundNavigation.obstacles.Length; index++)
            {
                NO328GroundObstacleDto obstacle = context.definition.groundNavigation.obstacles[index];
                NO328SceneMarker marker = CreateMarker(parent, NO328SceneMarkerKind.NavigationObstacle,
                    obstacle.id, Centroid(obstacle.points), 0f, context.definition,
                    "Rush_River scene-audit obstruction", obstacle.points);
                marker.sequenceIndex = index;
                context.navigationMarkers.Add(marker);
            }
        }

        private static NO328SceneMarker CreateMarker(
            Transform parent,
            NO328SceneMarkerKind kind,
            string id,
            NO328Point2Dto point,
            float radius,
            NO328MapGameplayDefinition definition,
            string sourcePath,
            NO328Point2Dto[] polygon)
        {
            GameObject gameObject = new GameObject(kind + "_" + SafeSceneName(id));
            gameObject.transform.SetParent(parent, false);
            NO328SceneMarker marker = gameObject.AddComponent<NO328SceneMarker>();
            marker.kind = kind;
            marker.markerId = id;
            marker.sequenceIndex = -1;
            marker.gameplayPosition = point == null ? Vector2.zero : new Vector2(point.x, point.y);
            marker.gameplayRadius = radius;
            marker.gameplayPolygon = ToVector2Array(polygon);
            marker.sourceHierarchyPath = sourcePath ?? string.Empty;
            marker.canonicalLayoutId = definition.layoutId;
            marker.canonicalContentHash = definition.contentHash;
            return marker;
        }

        private static void BuildCamera(BuildContext context)
        {
            Vector3 defaultFocus = MapGameplayToWorldPlanar(
                context.definition, context.definition.cameraBounds.defaultFocus);
            defaultFocus = SampleGround(defaultFocus);
            Quaternion rotation = Quaternion.Euler(52f, 135f, 0f);
            GameObject cameraObject = new GameObject("Main Camera - NO328 Orthographic Battle View");
            cameraObject.tag = "MainCamera";
            cameraObject.transform.SetParent(context.productionRoot.transform, false);
            cameraObject.transform.rotation = rotation;
            cameraObject.transform.position = defaultFocus - rotation * Vector3.forward * 125f;
            Camera camera = cameraObject.AddComponent<Camera>();
            camera.orthographic = true;
            camera.orthographicSize = 28f;
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = new Color(0.52f, 0.70f, 0.81f);
            camera.nearClipPlane = 0.1f;
            camera.farClipPlane = 400f;
            camera.allowHDR = false;
            camera.allowMSAA = true;
            cameraObject.AddComponent<AudioListener>();
            UniversalAdditionalCameraData additional = cameraObject.AddComponent<UniversalAdditionalCameraData>();
            additional.renderPostProcessing = false;
            additional.antialiasing = AntialiasingMode.SubpixelMorphologicalAntiAliasing;

            NO328CameraBoundsDto bounds = context.definition.cameraBounds;
            Vector3 min = MapGameplayToWorldPlanar(context.definition,
                new NO328Point2Dto { x = bounds.minX, y = bounds.minY });
            Vector3 max = MapGameplayToWorldPlanar(context.definition,
                new NO328Point2Dto { x = bounds.maxX, y = bounds.maxY });
            G45CameraController controller = cameraObject.AddComponent<G45CameraController>();
            controller.controlledCamera = camera;
            controller.homeTarget = defaultFocus;
            controller.battleOrthographicSize = 28f;
            controller.overviewOrthographicSize = 80f;
            controller.minOrthographicSize = 18f;
            controller.maxOrthographicSize = 82f;
            controller.xLimits = new Vector2(Mathf.Min(min.x, max.x), Mathf.Max(min.x, max.x));
            controller.zLimits = new Vector2(Mathf.Min(min.z, max.z), Mathf.Max(min.z, max.z));
            controller.zoomSpeed = 3.4f;
            controller.dragWorldPerPixel = 0.050f;
            context.camera = camera;
            context.cameraController = controller;
        }

        private static void BuildRuntime(BuildContext context)
        {
            GameObject runtime = new GameObject("NO328 Live Gameplay Presentation Runtime");
            runtime.transform.SetParent(context.productionRoot.transform, false);
            GameObject unitRoot = CreateChild(runtime.transform, "Runtime Units - Stable unitId and squadId mapping");

            NO328MapGameplayDefinitionLoader loader = runtime.AddComponent<NO328MapGameplayDefinitionLoader>();
            loader.streamingAssetsRelativePath = NO328MapGameplayDefinitionLoader.CanonicalRelativePath;
            loader.loadOnAwake = true;
            NO328GroundSurfaceRaycaster groundSurface = runtime.AddComponent<NO328GroundSurfaceRaycaster>();
            groundSurface.requiredGroundLayerName = "Ground";
            groundSurface.groundLayerMask = 1 << groundLayer;
            groundSurface.requireExclusiveGroundLayer = true;
            NO328MapCoordinateAdapter coordinates = runtime.AddComponent<NO328MapCoordinateAdapter>();
            coordinates.definitionLoader = loader;
            coordinates.groundSurface = groundSurface;
            coordinates.presentationHeightOffset = 0.04f;
            coordinates.rejectClicksOutsidePlayableArea = true;

            G45PresentationController presentation = runtime.AddComponent<G45PresentationController>();
            presentation.coordinates = coordinates;
            presentation.unitRoot = unitRoot.transform;
            presentation.infantryPrefab = LoadGameObject(CharacterRoot + "/CHAR_Infantry_V1.prefab");
            presentation.spearmanPrefab = LoadGameObject(CharacterRoot + "/CHAR_Spearman_V1.prefab");
            presentation.archerPrefab = LoadGameObject(CharacterRoot + "/CHAR_Archer_V1.prefab");
            presentation.shieldPrefab = LoadGameObject(CharacterRoot + "/CHAR_Shield_V1.prefab");
            presentation.objectivePresenters = context.objectivePresenters;
            presentation.deploymentZonePresenters = context.deploymentPresenters;
            presentation.useSnapshotMapLayout = true;
            presentation.interpolationSpeed = 12f;

            G45ChineseHud hud = runtime.AddComponent<G45ChineseHud>();
            hud.chineseFontAsset = chineseFont;
            G45RuntimeEvidence evidence = runtime.AddComponent<G45RuntimeEvidence>();
            evidence.videoFramesPerSecond = 8;
            evidence.videoJpegQuality = 72;
            evidence.forceWindowsEvidenceResolution = true;
            G45GameplayBridgeClient bridge = runtime.AddComponent<G45GameplayBridgeClient>();
            bridge.bridgeBaseUrl = "http://127.0.0.1:4319";
            bridge.pollInterval = 0.1f;
            bridge.autoLaunchWindowsSidecar = true;
            bridge.mapLayoutId = context.definition.layoutId;
            bridge.worldCamera = context.camera;
            bridge.coordinates = coordinates;
            bridge.no328MapDefinition = loader;
            bridge.no328GroundSurface = groundSurface;
            bridge.presentation = presentation;
            bridge.hud = hud;
            bridge.cameraController = context.cameraController;
            bridge.evidence = evidence;

            context.loader = loader;
            context.groundSurface = groundSurface;
            context.coordinates = coordinates;
            context.presentation = presentation;
            context.hud = hud;
            context.runtimeEvidence = evidence;
            context.bridge = bridge;
        }

        private static void BuildManifest(BuildContext context)
        {
            NO328ProductionSceneManifest manifest = context.productionRoot.AddComponent<NO328ProductionSceneManifest>();
            manifest.sourceSceneAssetPath = SourceScenePath;
            manifest.productionSceneAssetPath = ProductionScenePath;
            manifest.canonicalDefinitionProjectPath = CanonicalRepositoryRelativePath;
            manifest.streamingAssetsRelativePath = NO328MapGameplayDefinitionLoader.CanonicalRelativePath;
            manifest.canonicalLayoutId = context.definition.layoutId;
            manifest.canonicalLayoutVersion = context.definition.layoutVersion;
            manifest.canonicalContentHash = context.definition.contentHash;
            manifest.environmentRendererCount = context.rendererCount;
            manifest.convertedMaterialCount = ConvertedMaterials.Count;
            manifest.groundMeshColliderCount = context.colliderCount;
            manifest.disabledAuthorCameraCount = context.disabledCameras;
            manifest.disabledAuthorAudioListenerCount = context.disabledAudioListeners;
            manifest.disabledAuthorBehaviourCount = context.disabledBehaviours;
            manifest.groundLayer = groundLayer;
            manifest.environmentBounds = CalculateBounds(
                context.environmentRoot.GetComponentsInChildren<Renderer>(true));
            manifest.sceneAnchors = context.sceneAnchors.ToArray();
            manifest.objectiveMarkers = context.objectiveMarkers.ToArray();
            manifest.deploymentMarkers = context.deploymentMarkers.ToArray();
            manifest.aiMarkers = context.aiMarkers.ToArray();
            manifest.cameraBoundMarkers = context.cameraMarkers.ToArray();
            manifest.navigationMarkers = context.navigationMarkers.ToArray();
            manifest.objectivePresenters = context.objectivePresenters;
            manifest.deploymentPresenters = context.deploymentPresenters;
            manifest.definitionLoader = context.loader;
            manifest.coordinateAdapter = context.coordinates;
            manifest.groundSurface = context.groundSurface;
            manifest.gameplayBridge = context.bridge;
            manifest.presentation = context.presentation;
            manifest.hud = context.hud;
            manifest.cameraController = context.cameraController;
            manifest.evidence = context.runtimeEvidence;
            context.manifest = manifest;
        }

        private static void ApplyCanonicalHandshakeToScene(
            BuildContext context,
            NO328MapGameplayDefinition definition)
        {
            context.definition = definition;
            context.manifest.canonicalLayoutId = definition.layoutId;
            context.manifest.canonicalLayoutVersion = definition.layoutVersion;
            context.manifest.canonicalContentHash = definition.contentHash;
            context.bridge.mapLayoutId = definition.layoutId;
            foreach (NO328SceneMarker marker in UnityEngine.Object.FindObjectsOfType<NO328SceneMarker>(true))
            {
                marker.canonicalLayoutId = definition.layoutId;
                marker.canonicalContentHash = definition.contentHash;
            }
        }

        private static void ExportMapGameplayDefinitionFromSceneMarkers(
            Scene scene,
            NO328MapGameplayDefinition definition,
            out string markerManifestPath)
        {
            if (!scene.IsValid() || !scene.isLoaded)
                throw new InvalidOperationException("Production scene must be loaded before marker export.");
            NO328SceneMarker[] markers = scene.GetRootGameObjects()
                .SelectMany(root => root.GetComponentsInChildren<NO328SceneMarker>(true))
                .ToArray();
            if (markers.Length == 0) throw new InvalidDataException("Production scene has no NO328 markers.");

            foreach (string id in ObjectiveOrder)
            {
                NO328SceneMarker marker = RequireMarker(markers, NO328SceneMarkerKind.ObjectiveCapture, id);
                NO328ObjectiveDefinitionDto objective = definition.objectives.Find(id);
                objective.position = WorldToGameplayPlanar(definition, marker.transform.position);
                objective.radius = marker.gameplayRadius;
            }
            foreach (string id in RallyOrder)
            {
                NO328SceneMarker marker = RequireMarker(markers, NO328SceneMarkerKind.DeploymentZone, id);
                NO328RallyDefinitionDto rally = definition.rallies.Find(id);
                NO328Point2Dto position = WorldToGameplayPlanar(definition, marker.transform.position);
                rally.anchor = ClonePoint(position);
                rally.deploymentZone.center = ClonePoint(position);
                rally.deploymentZone.radius = marker.gameplayRadius;
            }
            ApplyAiMarkers(definition, markers);
            ApplyCameraMarkers(definition, markers);
            ApplyNavigationMarkers(definition, markers);

            string exported = JsonUtility.ToJson(definition, true);
            exported = Regex.Replace(exported,
                "\\s*\\\"contentHash\\\"\\s*:\\s*\\\"[^\\\"]*\\\"\\s*,",
                string.Empty,
                RegexOptions.CultureInvariant);
            string evidenceDirectory = EvidenceDirectory();
            Directory.CreateDirectory(evidenceDirectory);
            markerManifestPath = Path.Combine(evidenceDirectory, SceneExportFileName);
            File.WriteAllText(markerManifestPath, exported + "\n", new UTF8Encoding(false));
            RunCanonicalCli(markerManifestPath, CanonicalRepositoryAbsolutePath(), false);
        }

        private static void ApplyAiMarkers(
            NO328MapGameplayDefinition definition,
            NO328SceneMarker[] markers)
        {
            NO328GarrisonAnchorsDto anchors = definition.defense.garrisonAnchors;
            anchors.commandShield = AiPoint(definition, markers, "defense.garrisonAnchors.commandShield");
            anchors.commandArcher = AiPoint(definition, markers, "defense.garrisonAnchors.commandArcher");
            anchors.barracks = AiPoint(definition, markers, "defense.garrisonAnchors.barracks");
            anchors.workshop = AiPoint(definition, markers, "defense.garrisonAnchors.workshop");
            anchors.granary = AiPoint(definition, markers, "defense.garrisonAnchors.granary");
            anchors.reserveInfantry = AiPoint(definition, markers, "defense.garrisonAnchors.reserveInfantry");
            anchors.reserveSpearman = AiPoint(definition, markers, "defense.garrisonAnchors.reserveSpearman");
            definition.defense.reserveAnchor = AiPoint(definition, markers, "defense.reserveAnchor");
            NO328SceneMarker supply = RequireMarker(markers, NO328SceneMarkerKind.AIAnchor, "defense.supplyArea");
            definition.defense.supplyArea.center = WorldToGameplayPlanar(definition, supply.transform.position);
            definition.defense.supplyArea.radius = supply.gameplayRadius;
            var reinforcements = new List<NO328Point2Dto>();
            for (int index = 0; ; index++)
            {
                NO328SceneMarker marker = FindMarker(markers, NO328SceneMarkerKind.AIAnchor,
                    "defense.reinforcementSpawnPoints." + index);
                if (marker == null) break;
                reinforcements.Add(WorldToGameplayPlanar(definition, marker.transform.position));
            }
            definition.defense.reinforcementSpawnPoints = reinforcements.ToArray();
            definition.defense.commandDefenseAnchor = AiPoint(
                definition, markers, "defense.commandDefenseAnchor");
        }

        private static NO328Point2Dto AiPoint(
            NO328MapGameplayDefinition definition,
            NO328SceneMarker[] markers,
            string id)
        {
            return WorldToGameplayPlanar(
                definition,
                RequireMarker(markers, NO328SceneMarkerKind.AIAnchor, id).transform.position);
        }

        private static void ApplyCameraMarkers(
            NO328MapGameplayDefinition definition,
            NO328SceneMarker[] markers)
        {
            NO328Point2Dto min = WorldToGameplayPlanar(definition,
                RequireMarker(markers, NO328SceneMarkerKind.CameraBound, "cameraBounds.min").transform.position);
            NO328Point2Dto max = WorldToGameplayPlanar(definition,
                RequireMarker(markers, NO328SceneMarkerKind.CameraBound, "cameraBounds.max").transform.position);
            definition.cameraBounds.minX = Mathf.Min(min.x, max.x);
            definition.cameraBounds.maxX = Mathf.Max(min.x, max.x);
            definition.cameraBounds.minY = Mathf.Min(min.y, max.y);
            definition.cameraBounds.maxY = Mathf.Max(min.y, max.y);
            definition.cameraBounds.defaultFocus = WorldToGameplayPlanar(definition,
                RequireMarker(markers, NO328SceneMarkerKind.CameraBound,
                    "cameraBounds.defaultFocus").transform.position);
            definition.cameraBounds.overviewFocus = WorldToGameplayPlanar(definition,
                RequireMarker(markers, NO328SceneMarkerKind.CameraBound,
                    "cameraBounds.overviewFocus").transform.position);
        }

        private static void ApplyNavigationMarkers(
            NO328MapGameplayDefinition definition,
            NO328SceneMarker[] markers)
        {
            definition.groundNavigation.playableArea = ToDtoArray(RequireMarker(
                markers, NO328SceneMarkerKind.PlayableArea,
                "groundNavigation.playableArea").gameplayPolygon);
            definition.villageDefenseArea = ToDtoArray(RequireMarker(
                markers, NO328SceneMarkerKind.VillageDefenseArea,
                "villageDefenseArea").gameplayPolygon);
            definition.groundNavigation.obstacles = markers
                .Where(marker => marker.kind == NO328SceneMarkerKind.NavigationObstacle)
                .OrderBy(marker => marker.sequenceIndex)
                .ThenBy(marker => marker.markerId, StringComparer.Ordinal)
                .Select(marker => new NO328GroundObstacleDto
                {
                    id = marker.markerId,
                    points = ToDtoArray(marker.gameplayPolygon)
                })
                .ToArray();
        }

        private static bool ValidateSceneMarkerRoundTrip(
            Scene scene,
            NO328MapGameplayDefinition definition)
        {
            NO328SceneMarker[] markers = scene.GetRootGameObjects()
                .SelectMany(root => root.GetComponentsInChildren<NO328SceneMarker>(true)).ToArray();
            foreach (string id in ObjectiveOrder)
            {
                NO328Point2Dto markerPoint = WorldToGameplayPlanar(definition,
                    RequireMarker(markers, NO328SceneMarkerKind.ObjectiveCapture, id).transform.position);
                if (!Near(markerPoint, definition.objectives.Find(id).position)) return false;
            }
            foreach (string id in RallyOrder)
            {
                NO328Point2Dto markerPoint = WorldToGameplayPlanar(definition,
                    RequireMarker(markers, NO328SceneMarkerKind.DeploymentZone, id).transform.position);
                if (!Near(markerPoint, definition.rallies.Find(id).deploymentZone.center)) return false;
            }
            int obstacleMarkerCount = markers.Count(marker =>
                marker.kind == NO328SceneMarkerKind.NavigationObstacle);
            return obstacleMarkerCount == definition.groundNavigation.obstacles.Length;
        }

        private static void RunCanonicalCliCheck(string markerManifestPath)
        {
            RunCanonicalCli(markerManifestPath, CanonicalRepositoryAbsolutePath(), true);
        }

        private static void RunCanonicalCli(string input, string output, bool check)
        {
            string arguments = Quote(CanonicalToolAbsolutePath())
                + " --input " + Quote(input)
                + " --output " + Quote(output)
                + (check ? " --check" : string.Empty);
            var startInfo = new ProcessStartInfo
            {
                FileName = "node",
                Arguments = arguments,
                WorkingDirectory = RepositoryRoot(),
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };
            using (Process process = Process.Start(startInfo))
            {
                if (process == null) throw new InvalidOperationException("Unable to start canonical Node CLI.");
                string stdout = process.StandardOutput.ReadToEnd();
                string stderr = process.StandardError.ReadToEnd();
                process.WaitForExit();
                if (process.ExitCode != 0)
                    throw new InvalidOperationException("Canonical Node CLI failed (" + process.ExitCode
                        + "): " + stdout + " " + stderr);
                Debug.Log("[NO328_CANONICAL_CLI] " + (check ? "check" : "write")
                    + " stdout=" + stdout.Trim() + " stderr=" + stderr.Trim());
            }
        }

        private static void CopyCanonicalToStreamingAssets()
        {
            byte[] bytes = File.ReadAllBytes(CanonicalRepositoryAbsolutePath());
            string mirror = AssetAbsolutePath(StreamingAssetPath);
            Directory.CreateDirectory(Path.GetDirectoryName(mirror) ?? throw new InvalidOperationException());
            File.WriteAllBytes(mirror, bytes);
            AssetDatabase.ImportAsset(StreamingAssetPath, ImportAssetOptions.ForceSynchronousImport);
            if (!bytes.SequenceEqual(File.ReadAllBytes(mirror)))
                throw new InvalidDataException("Canonical StreamingAssets byte copy verification failed.");
        }

        private static NO328MapGameplayDefinition LoadCanonicalDefinition()
        {
            string json = File.ReadAllText(CanonicalRepositoryAbsolutePath(), Encoding.UTF8);
            NO328MapGameplayDefinition definition = JsonUtility.FromJson<NO328MapGameplayDefinition>(json);
            if (definition == null) throw new InvalidDataException("Canonical map definition could not be parsed.");
            if (!string.Equals(definition.mapId, "MAP01_FRONTIER_VILLAGE", StringComparison.Ordinal)
                || !string.Equals(definition.layoutId, "NO328_RUSH_RIVER_V1", StringComparison.Ordinal))
                throw new InvalidDataException("Unexpected canonical map/layout identity.");
            return definition;
        }

        private static void WriteBuildEvidence(
            BuildContext context,
            NO328MapGameplayDefinition definition,
            string markerManifestPath,
            string screenshot,
            string sourceBefore,
            string sourceAfter,
            byte[] rootBytes,
            byte[] mirrorBytes,
            bool bytesEqual,
            bool markerRoundTrip)
        {
            var evidence = new BuildEvidence
            {
                generatedAtUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                engineVersion = Application.unityVersion,
                sourceScene = SourceScenePath,
                productionScene = ProductionScenePath,
                canonicalSource = CanonicalRepositoryRelativePath,
                canonicalMirror = NO328MapGameplayDefinitionLoader.CanonicalRelativePath,
                sceneMarkerManifest = ProjectRelative(markerManifestPath),
                canonicalContentHash = definition.contentHash,
                rootCanonicalFileSha256 = BytesSha256(rootBytes),
                streamingMirrorFileSha256 = BytesSha256(mirrorBytes),
                canonicalBytesIdentical = bytesEqual,
                canonicalCliCheckPassed = true,
                markerRoundTripPassed = markerRoundTrip,
                sourceSceneSha256Before = sourceBefore,
                sourceSceneSha256After = sourceAfter,
                sourceSceneUnchanged = string.Equals(sourceBefore, sourceAfter, StringComparison.Ordinal),
                originalRootCount = context.originalRootCount,
                environmentRendererCount = context.rendererCount,
                convertedMaterialCount = ConvertedMaterials.Count,
                groundMeshColliderCount = context.colliderCount,
                disabledAuthorCameraCount = context.disabledCameras,
                disabledAuthorAudioListenerCount = context.disabledAudioListeners,
                disabledAuthorBehaviourCount = context.disabledBehaviours,
                sceneAnchorCount = context.sceneAnchors.Count,
                objectiveMarkerCount = context.objectiveMarkers.Count,
                deploymentMarkerCount = context.deploymentMarkers.Count,
                aiMarkerCount = context.aiMarkers.Count,
                cameraMarkerCount = context.cameraMarkers.Count,
                navigationMarkerCount = context.navigationMarkers.Count,
                objectivePresenterCount = context.objectivePresenters.Length,
                deploymentPresenterCount = context.deploymentPresenters.Length,
                groundLayerName = "Ground",
                groundLayerIndex = groundLayer,
                renderPipeline = GraphicsSettings.currentRenderPipeline != null
                    ? GraphicsSettings.currentRenderPipeline.name
                    : "NONE",
                editorBaselineScreenshot = ProjectRelative(screenshot),
                generatedCharacterPrefabBindings = new[]
                {
                    CharacterRoot + "/CHAR_Infantry_V1.prefab",
                    CharacterRoot + "/CHAR_Spearman_V1.prefab",
                    CharacterRoot + "/CHAR_Archer_V1.prefab",
                    CharacterRoot + "/CHAR_Shield_V1.prefab"
                },
                result = "PASS",
                notes = "Source scene copied without save; original cameras/audio disabled only in production copy; "
                    + "ground raycast layer contains only authored Ground meshes and four bridge meshes; "
                    + "scene markers export root canonical JSON through the shared Node canonicalizer."
            };
            string path = Path.Combine(EvidenceDirectory(), "NO328ProductionSceneBuild.evidence.json");
            File.WriteAllText(path, JsonUtility.ToJson(evidence, true) + "\n", new UTF8Encoding(false));
        }

        private static string CaptureEditorBaseline(Camera camera)
        {
            if (camera == null) return string.Empty;
            string output = Path.Combine(EvidenceDirectory(), "NO328ProductionScene.editor-baseline.png");
            Directory.CreateDirectory(Path.GetDirectoryName(output) ?? throw new InvalidOperationException());
            RenderTexture texture = RenderTexture.GetTemporary(1280, 720, 24, RenderTextureFormat.ARGB32);
            RenderTexture previous = RenderTexture.active;
            RenderTexture oldTarget = camera.targetTexture;
            try
            {
                camera.targetTexture = texture;
                RenderTexture.active = texture;
                camera.Render();
                var image = new Texture2D(1280, 720, TextureFormat.RGB24, false);
                image.ReadPixels(new Rect(0, 0, 1280, 720), 0, 0);
                image.Apply();
                File.WriteAllBytes(output, image.EncodeToPNG());
                UnityEngine.Object.DestroyImmediate(image);
            }
            finally
            {
                camera.targetTexture = oldTarget;
                RenderTexture.active = previous;
                RenderTexture.ReleaseTemporary(texture);
            }
            return output;
        }

        private static string BundleGameplayBridge(string outputDirectory)
        {
            string sourceDirectory = Path.Combine(RepositoryRoot(), "dist-g45-bridge");
            string source = Path.Combine(sourceDirectory, "g45-gameplay-host.mjs");
            if (!File.Exists(source))
            {
                Debug.LogWarning("NO328 gameplay bridge bundle is unavailable: " + source);
                return string.Empty;
            }
            string targetDirectory = Path.Combine(outputDirectory, "GameplayBridge");
            Directory.CreateDirectory(targetDirectory);
            string target = Path.Combine(targetDirectory, "g45-gameplay-host.mjs");
            File.Copy(source, target, true);
            string sourceMap = source + ".map";
            if (File.Exists(sourceMap)) File.Copy(sourceMap, target + ".map", true);
            return target;
        }

        private static string WriteWindowsLauncher(string outputDirectory, bool acceptance)
        {
            string fileName = acceptance
                ? "Start_StrategyDefense_NO328_Acceptance.cmd"
                : "Start_StrategyDefense_NO328.cmd";
            string path = Path.Combine(outputDirectory, fileName);
            string flags = acceptance
                ? " -no328AutomatedAcceptance -no328EvidenceDir \"%~dp0Evidence\""
                : string.Empty;
            File.WriteAllText(path,
                "@echo off\r\n"
                + "cd /d \"%~dp0\"\r\n"
                + (acceptance ? "if not exist \"%~dp0Evidence\" mkdir \"%~dp0Evidence\"\r\n" : string.Empty)
                + "start \"Strategy Defense NO328\" \"StrategyDefenseNO328.exe\""
                + " -screen-width 1280 -screen-height 720 -screen-fullscreen 0"
                + flags + "\r\n",
                new UTF8Encoding(false));
            return path;
        }

        private static Renderer CreateRing(
            Transform parent,
            string name,
            float radius,
            Material material)
        {
            GameObject ring = new GameObject(name, typeof(MeshFilter), typeof(MeshRenderer));
            ring.transform.SetParent(parent, false);
            ring.transform.localPosition = new Vector3(0f, 0.04f, 0f);
            ring.transform.localScale = new Vector3(radius, 1f, radius);
            ring.GetComponent<MeshFilter>().sharedMesh = annulusMesh;
            MeshRenderer renderer = ring.GetComponent<MeshRenderer>();
            renderer.sharedMaterial = material;
            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.receiveShadows = false;
            return renderer;
        }

        private static GameObject InstantiateBanner(Transform parent, Vector3 ground, bool blue)
        {
            string path = BannerRoot + (blue ? "/TT_Banner_Blue_A.prefab" : "/TT_Banner_Red.prefab");
            GameObject source = LoadGameObject(path);
            GameObject instance = PrefabUtility.InstantiatePrefab(source, parent) as GameObject;
            if (instance == null) instance = UnityEngine.Object.Instantiate(source, parent);
            instance.name = blue ? "Blue Control Banner" : "Red Control Banner";
            instance.transform.position = ground + new Vector3(1.7f, 0f, 1.2f);
            Bounds bounds = CalculateBounds(instance.GetComponentsInChildren<Renderer>(true));
            if (bounds.size.y > 0.001f)
                instance.transform.localScale *= Mathf.Clamp(2.8f / bounds.size.y, 0.05f, 8f);
            bounds = CalculateBounds(instance.GetComponentsInChildren<Renderer>(true));
            instance.transform.position += Vector3.up * (ground.y - bounds.min.y);
            foreach (Renderer renderer in instance.GetComponentsInChildren<Renderer>(true))
            {
                int slots = Mathf.Max(1, renderer.sharedMaterials.Length);
                renderer.sharedMaterials = Enumerable.Repeat(
                    blue ? blueBannerMaterial : redBannerMaterial, slots).ToArray();
            }
            return instance;
        }

        private static TextMesh CreateWorldLabel(Transform parent, string text, Vector3 localPosition)
        {
            GameObject labelObject = new GameObject("Chinese World Label", typeof(TextMesh));
            labelObject.transform.SetParent(parent, false);
            labelObject.transform.localPosition = localPosition;
            TextMesh label = labelObject.GetComponent<TextMesh>();
            label.text = text;
            label.anchor = TextAnchor.LowerCenter;
            label.alignment = TextAlignment.Center;
            label.characterSize = 0.075f;
            label.fontSize = 42;
            label.color = Color.white;
            label.richText = false;
            label.font = chineseFont;
            MeshRenderer renderer = label.GetComponent<MeshRenderer>();
            if (renderer != null) renderer.sharedMaterial = chineseFont.material;
            return label;
        }

        private static Material CreateLitMaterial(string name, Color color, Texture texture)
        {
            return CreateLitMaterialAtPath(MaterialsRoot + "/" + name + ".mat", color, texture);
        }

        private static Material CreateLitMaterialAtPath(string path, Color color, Texture texture)
        {
            Material existing = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (existing != null) return existing;
            Shader shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null) throw new InvalidOperationException("URP/Lit shader is unavailable.");
            var material = new Material(shader)
            {
                name = Path.GetFileNameWithoutExtension(path),
                enableInstancing = true
            };
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", color);
            if (texture != null && material.HasProperty("_BaseMap")) material.SetTexture("_BaseMap", texture);
            if (material.HasProperty("_Metallic")) material.SetFloat("_Metallic", 0f);
            if (material.HasProperty("_Smoothness")) material.SetFloat("_Smoothness", 0.02f);
            AssetDatabase.CreateAsset(material, path);
            return material;
        }

        private static Material CreateTransparentLitMaterial(string name, Color color)
        {
            Material material = CreateLitMaterial(name, color, null);
            if (material.HasProperty("_Surface")) material.SetFloat("_Surface", 1f);
            if (material.HasProperty("_Blend")) material.SetFloat("_Blend", 0f);
            if (material.HasProperty("_SrcBlend")) material.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
            if (material.HasProperty("_DstBlend")) material.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha);
            if (material.HasProperty("_ZWrite")) material.SetFloat("_ZWrite", 0f);
            material.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
            material.renderQueue = (int)RenderQueue.Transparent;
            return material;
        }

        private static Mesh CreateAnnulusMesh(int segments, float inner, float outer)
        {
            var vertices = new Vector3[(segments + 1) * 2];
            var uv = new Vector2[vertices.Length];
            var triangles = new int[segments * 6];
            for (int index = 0; index <= segments; index++)
            {
                float angle = index / (float)segments * Mathf.PI * 2f;
                float x = Mathf.Cos(angle);
                float z = Mathf.Sin(angle);
                vertices[index * 2] = new Vector3(x * inner, 0f, z * inner);
                vertices[index * 2 + 1] = new Vector3(x * outer, 0f, z * outer);
                uv[index * 2] = new Vector2(index / (float)segments, 0f);
                uv[index * 2 + 1] = new Vector2(index / (float)segments, 1f);
                if (index == segments) continue;
                int triangle = index * 6;
                int vertex = index * 2;
                triangles[triangle] = vertex;
                triangles[triangle + 1] = vertex + 1;
                triangles[triangle + 2] = vertex + 2;
                triangles[triangle + 3] = vertex + 1;
                triangles[triangle + 4] = vertex + 3;
                triangles[triangle + 5] = vertex + 2;
            }
            var mesh = new Mesh { name = "MESH_NO328_Annulus" };
            mesh.vertices = vertices;
            mesh.uv = uv;
            mesh.triangles = triangles;
            mesh.RecalculateNormals();
            mesh.RecalculateBounds();
            return mesh;
        }

        private static Vector3 MapGameplayToWorldPlanar(
            NO328MapGameplayDefinition definition,
            NO328Point2Dto point)
        {
            NO328CoordinateMappingDto mapping = definition.coordinateMapping;
            float xDistance = (point.x - mapping.gameplayOrigin.x)
                * mapping.worldUnitsPerGameplayUnit;
            float yDistance = (point.y - mapping.gameplayOrigin.y)
                * mapping.worldUnitsPerGameplayUnit;
            return ToVector3(mapping.worldOrigin)
                + ToVector3(mapping.gameXWorldAxis) * xDistance
                + ToVector3(mapping.gameYWorldAxis) * yDistance;
        }

        private static NO328Point2Dto WorldToGameplayPlanar(
            NO328MapGameplayDefinition definition,
            Vector3 world)
        {
            NO328CoordinateMappingDto mapping = definition.coordinateMapping;
            float determinant = mapping.gameXWorldAxis.x * mapping.gameYWorldAxis.z
                - mapping.gameXWorldAxis.z * mapping.gameYWorldAxis.x;
            if (Mathf.Abs(determinant) <= 0.000001f)
                throw new InvalidDataException("Canonical coordinate axes are not invertible.");
            float deltaX = world.x - mapping.worldOrigin.x;
            float deltaZ = world.z - mapping.worldOrigin.z;
            float xDistance = (deltaX * mapping.gameYWorldAxis.z
                - deltaZ * mapping.gameYWorldAxis.x) / determinant;
            float yDistance = (mapping.gameXWorldAxis.x * deltaZ
                - mapping.gameXWorldAxis.z * deltaX) / determinant;
            return new NO328Point2Dto
            {
                x = mapping.gameplayOrigin.x + xDistance / mapping.worldUnitsPerGameplayUnit,
                y = mapping.gameplayOrigin.y + yDistance / mapping.worldUnitsPerGameplayUnit
            };
        }

        private static Vector3 SampleGround(Vector3 planar)
        {
            Ray ray = new Ray(new Vector3(planar.x, 250f, planar.z), Vector3.down);
            if (Physics.Raycast(ray, out RaycastHit hit, 500f, 1 << groundLayer, QueryTriggerInteraction.Ignore))
                return hit.point + Vector3.up * 0.04f;
            return new Vector3(planar.x, planar.y + 0.04f, planar.z);
        }

        private static Bounds CalculateBounds(IEnumerable<Renderer> renderers)
        {
            bool initialized = false;
            Bounds bounds = default;
            foreach (Renderer renderer in renderers)
            {
                if (renderer == null) continue;
                if (!initialized)
                {
                    bounds = renderer.bounds;
                    initialized = true;
                }
                else bounds.Encapsulate(renderer.bounds);
            }
            return bounds;
        }

        private static NO328SceneMarker RequireMarker(
            IEnumerable<NO328SceneMarker> markers,
            NO328SceneMarkerKind kind,
            string id)
        {
            NO328SceneMarker marker = FindMarker(markers, kind, id);
            if (marker == null) throw new InvalidDataException("Required scene marker is missing: " + kind + "/" + id);
            return marker;
        }

        private static NO328SceneMarker FindMarker(
            IEnumerable<NO328SceneMarker> markers,
            NO328SceneMarkerKind kind,
            string id)
        {
            return markers.FirstOrDefault(marker => marker != null
                && marker.kind == kind
                && string.Equals(marker.markerId, id, StringComparison.Ordinal));
        }

        private static NO328Point2Dto Centroid(NO328Point2Dto[] points)
        {
            if (points == null || points.Length == 0) return new NO328Point2Dto();
            return new NO328Point2Dto
            {
                x = points.Average(point => point.x),
                y = points.Average(point => point.y)
            };
        }

        private static Vector2[] ToVector2Array(NO328Point2Dto[] points)
        {
            return points == null
                ? Array.Empty<Vector2>()
                : points.Select(point => new Vector2(point.x, point.y)).ToArray();
        }

        private static NO328Point2Dto[] ToDtoArray(Vector2[] points)
        {
            return points == null
                ? Array.Empty<NO328Point2Dto>()
                : points.Select(point => new NO328Point2Dto { x = point.x, y = point.y }).ToArray();
        }

        private static NO328Point2Dto ClonePoint(NO328Point2Dto point)
        {
            return new NO328Point2Dto { x = point.x, y = point.y };
        }

        private static bool Near(NO328Point2Dto left, NO328Point2Dto right)
        {
            return left != null && right != null
                && Mathf.Abs(left.x - right.x) <= 0.002f
                && Mathf.Abs(left.y - right.y) <= 0.002f;
        }

        private static Vector3 ToVector3(NO328WorldPoint3Dto point)
        {
            return new Vector3(point.x, point.y, point.z);
        }

        private static GameObject CreateChild(Transform parent, string name)
        {
            GameObject child = new GameObject(name);
            child.transform.SetParent(parent, false);
            return child;
        }

        private static GameObject LoadGameObject(string path)
        {
            GameObject value = AssetDatabase.LoadAssetAtPath<GameObject>(path);
            if (value == null) throw new FileNotFoundException("GameObject asset not found.", path);
            return value;
        }

        private static string ObjectiveChineseName(string id)
        {
            switch (id)
            {
                case "COMMAND": return "指挥所";
                case "BARRACKS": return "兵营";
                case "WORKSHOP": return "工坊";
                case "GRANARY": return "粮仓";
                default: return id;
            }
        }

        private static int EnsureLayer(string layerName)
        {
            int existing = LayerMask.NameToLayer(layerName);
            if (existing >= 0) return existing;
            SerializedObject tagManager = new SerializedObject(
                AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/TagManager.asset")[0]);
            SerializedProperty layers = tagManager.FindProperty("layers");
            for (int index = 8; index < 32; index++)
            {
                SerializedProperty slot = layers.GetArrayElementAtIndex(index);
                if (!string.IsNullOrEmpty(slot.stringValue)) continue;
                slot.stringValue = layerName;
                tagManager.ApplyModifiedProperties();
                return index;
            }
            throw new InvalidOperationException("No free user layer is available for Ground.");
        }

        private static void EnsureAssetFolder(string path)
        {
            if (AssetDatabase.IsValidFolder(path)) return;
            string parent = Path.GetDirectoryName(path)?.Replace('\\', '/');
            if (string.IsNullOrEmpty(parent)) return;
            EnsureAssetFolder(parent);
            AssetDatabase.CreateFolder(parent, Path.GetFileName(path));
        }

        private static string RepositoryRoot()
        {
            return Path.GetFullPath(Path.Combine(Application.dataPath, "..", ".."));
        }

        private static string ProjectRoot()
        {
            return Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
        }

        private static string CanonicalRepositoryAbsolutePath()
        {
            return Path.Combine(RepositoryRoot(), CanonicalRepositoryRelativePath.Replace('/', Path.DirectorySeparatorChar));
        }

        private static string CanonicalToolAbsolutePath()
        {
            return Path.Combine(RepositoryRoot(), CanonicalToolRepositoryRelativePath.Replace('/', Path.DirectorySeparatorChar));
        }

        private static string AssetAbsolutePath(string assetPath)
        {
            return Path.GetFullPath(Path.Combine(ProjectRoot(), assetPath.Replace('/', Path.DirectorySeparatorChar)));
        }

        private static string EvidenceDirectory()
        {
            return Path.Combine(ProjectRoot(), "Evidence", "NO328ProductionBuild");
        }

        private static string ProjectRelative(string absolute)
        {
            string root = ProjectRoot().TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            return absolute.StartsWith(root, StringComparison.OrdinalIgnoreCase)
                ? absolute.Substring(root.Length).Replace('\\', '/')
                : absolute.Replace('\\', '/');
        }

        private static string FileSha256(string path)
        {
            return BytesSha256(File.ReadAllBytes(path));
        }

        private static string BytesSha256(byte[] bytes)
        {
            using (SHA256 sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", string.Empty).ToLowerInvariant();
        }

        private static string SafeAssetName(string value)
        {
            if (string.IsNullOrEmpty(value)) return "Unnamed";
            foreach (char invalid in Path.GetInvalidFileNameChars()) value = value.Replace(invalid, '_');
            return value.Replace(' ', '_').Replace('/', '_').Replace('\\', '_');
        }

        private static string SafeSceneName(string value)
        {
            return string.IsNullOrEmpty(value)
                ? "Unnamed"
                : value.Replace('/', '_').Replace('\\', '_').Replace('.', '_').Replace(' ', '_');
        }

        private static string Quote(string value)
        {
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        }
    }
}
