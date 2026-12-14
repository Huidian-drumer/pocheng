using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using StrategyDefense.NO328OriginalRestore;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.SceneManagement;
using Debug = UnityEngine.Debug;

namespace StrategyDefense.NO328OriginalRestore.Editor
{
    /// <summary>
    /// Produces two review-only scenes without touching the TARBO source scene
    /// or the protected NO328 production baseline.  The first is a direct copy
    /// of the original authored scene with the already-approved URP material
    /// compatibility mapping.  The second is a clean copy of the protected
    /// production scene with every gameplay/presentation object disabled.
    /// </summary>
    public static class NO328OriginalEnvironmentRestoreBuilder
    {
        private const string TaskId = "NO328_ORIGINAL_ENVIRONMENT_RESTORE_AND_GAMEPLAY_BINDING";
        private const string SourceScene =
            "Assets/TARBO-TowerDefensePack/Demo/Tarbo Rush_River.unity";
        private const string ProtectedProductionScene =
            "Assets/StrategyDefense/NO328/Generated/Scenes/MAP01_FRONTIER_VILLAGE_NO328_PRODUCTION.unity";
        private const string GeneratedRoot =
            "Assets/StrategyDefense/NO328OriginalRestore/Generated";
        private const string GeneratedScenes = GeneratedRoot + "/Scenes";
        private const string OriginalReviewScene =
            GeneratedScenes + "/NO328_ORIGINAL_REFERENCE_RUNTIME.unity";
        private const string ProductionCleanScene =
            GeneratedScenes + "/NO328_PRODUCTION_CLEAN_RUNTIME.unity";
        private const string FontPath =
            "Assets/StrategyDefense/G45/ThirdParty/NotoSansSC/NotoSansCJKsc-Regular.otf";
        private const string EnvironmentMaterial =
            "Assets/StrategyDefense/NO328/Generated/Materials/MAT_NO328_Converted_Environment.mat";
        private const string StructuresMaterial =
            "Assets/StrategyDefense/NO328/Generated/Materials/MAT_NO328_Converted_Structures.mat";
        private const string TowersMaterial =
            "Assets/StrategyDefense/NO328/Generated/Materials/MAT_NO328_Converted_Towers_Violet.mat";
        private const string EnvironmentRootName =
            "NO328 Rush River Environment - Preserved Source Copy";
        private const string ProductionRootName = "MAP01_FRONTIER_VILLAGE_NO328_PRODUCTION";
        private const string BuildFolderName = "NO328OriginalEnvironmentRestoreReview";

        private static readonly Vector3 ReviewCameraPosition =
            new Vector3(-135.47781372070313f, 210.06129455566407f, 85.3925552368164f);
        private static readonly Vector3 ReviewCameraEuler = new Vector3(52.0000076f, 135f, 0f);
        private const float ReviewOrthographicSize = 79.41007995605469f;

        [Serializable]
        private sealed class BindingRecord
        {
            public string bindingId;
            public string status = "PENDING_USER_CONFIRMATION";
            public string sourceHierarchyPath;
            public Vector3 worldPosition;
            public int rendererCount;
            public Vector3 rendererBoundsCenter;
            public Vector3 rendererBoundsSize;
            public string purpose;
            public string caveat;
        }

        [Serializable]
        private sealed class BindingTable
        {
            public string task = TaskId;
            public string generatedAtUtc;
            public string sourceScene = SourceScene;
            public string productionScene = ProductionCleanScene;
            public string status = "PENDING_USER_CONFIRMATION";
            public string coordinateMapping =
                "worldX=-88.13+0.1*gameX; worldZ=28-0.1*gameY; worldY=Ground sample";
            public string northOrientation = "NEGATIVE_GAME_Y";
            public string gameplayConnectionState =
                "NOT_STARTED_BY_DESIGN_PENDING_USER_ENVIRONMENT_CONFIRMATION";
            public BindingRecord[] bindings;
            public string[] routeReviewNotes;
        }

        [Serializable]
        private sealed class BuildManifest
        {
            public string task = TaskId;
            public string generatedAtUtc;
            public string engineVersion;
            public string sourceScene = SourceScene;
            public string protectedProductionScene = ProtectedProductionScene;
            public string sourceSceneSha256Before;
            public string sourceSceneSha256After;
            public string productionSceneSha256Before;
            public string productionSceneSha256After;
            public bool sourceSceneUnchanged;
            public bool protectedProductionSceneUnchanged;
            public string originalReviewScene = OriginalReviewScene;
            public string productionCleanScene = ProductionCleanScene;
            public int originalEnvironmentRendererCount;
            public int cleanProductionEnvironmentRendererCount;
            public int originalVisibleRendererCount;
            public int cleanProductionVisibleRendererCount;
            public int urpMaterialSlotRemapCount;
            public int disabledProductionObjectCount;
            public string[] disabledProductionObjects;
            public string cameraProjection;
            public Vector3 cameraPosition;
            public Vector3 cameraEulerAngles;
            public float cameraOrthographicSize;
            public bool gameplayMarkersVisible;
            public string gameplayConnectionState;
            public string executable;
            public string launcher;
            public string result;
            public double buildSeconds;
            public long buildBytes;
            public int buildFileCount;
            public int errors;
            public int warnings;
            public string notes;
        }

        private sealed class SceneBuildResult
        {
            public Scene scene;
            public Transform environment;
            public Camera camera;
            public int environmentRenderers;
            public int visibleRenderers;
            public int materialRemaps;
            public string[] disabledObjects = Array.Empty<string>();
            public BindingRecord[] bindings = Array.Empty<BindingRecord>();
        }

        [MenuItem("Strategy Defense/NO328/Build Original Environment Restore Review")]
        public static void BuildWindowsFromMenu()
        {
            BuildWindows();
        }

        // -executeMethod StrategyDefense.NO328OriginalRestore.Editor.NO328OriginalEnvironmentRestoreBuilder.BuildWindowsBatch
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
                        Path.Combine(folder, "NO328_ORIGINAL_RESTORE_BUILD_FAILURE.txt"),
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
            ValidateInputs();
            EnsureFolders();

            string sourceAbsolute = AssetAbsolute(SourceScene);
            string protectedAbsolute = AssetAbsolute(ProtectedProductionScene);
            string sourceHashBefore = Sha256(sourceAbsolute);
            string protectedHashBefore = Sha256(protectedAbsolute);

            SceneBuildResult original = BuildOriginalReferenceScene(sourceHashBefore, protectedHashBefore);
            SceneBuildResult clean = BuildCleanProductionScene(sourceHashBefore, protectedHashBefore);
            WriteBindingTable(clean.bindings);

            EditorBuildSettings.scenes = new[]
            {
                new EditorBuildSettingsScene(OriginalReviewScene, true),
                new EditorBuildSettingsScene(ProductionCleanScene, true)
            };
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();

            if (!EditorUserBuildSettings.SwitchActiveBuildTarget(
                    BuildTargetGroup.Standalone, BuildTarget.StandaloneWindows64))
                throw new InvalidOperationException("Unable to switch to Windows x86_64.");

            string outputDirectory = Path.Combine(ProjectRoot(), "Builds", BuildFolderName);
            Directory.CreateDirectory(outputDirectory);
            string executable = Path.Combine(
                outputDirectory, "StrategyDefenseNO328OriginalRestoreReview.exe");

            Stopwatch timer = Stopwatch.StartNew();
            BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { OriginalReviewScene, ProductionCleanScene },
                locationPathName = executable,
                target = BuildTarget.StandaloneWindows64,
                targetGroup = BuildTargetGroup.Standalone,
                options = BuildOptions.None
            });
            timer.Stop();

            if (report.summary.result != BuildResult.Succeeded)
                throw new InvalidOperationException(
                    "NO328 original restore review build failed: " + report.summary.result);

            string launcher = WriteLauncher(outputDirectory);
            string sourceHashAfter = Sha256(sourceAbsolute);
            string protectedHashAfter = Sha256(protectedAbsolute);
            if (!string.Equals(sourceHashBefore, sourceHashAfter, StringComparison.Ordinal))
                throw new InvalidDataException("The original TARBO scene changed during review build.");
            if (!string.Equals(protectedHashBefore, protectedHashAfter, StringComparison.Ordinal))
                throw new InvalidDataException("The protected NO328 production baseline changed during review build.");

            string[] buildFiles = Directory.GetFiles(outputDirectory, "*", SearchOption.AllDirectories);
            var manifest = new BuildManifest
            {
                generatedAtUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                engineVersion = Application.unityVersion,
                sourceSceneSha256Before = sourceHashBefore,
                sourceSceneSha256After = sourceHashAfter,
                productionSceneSha256Before = protectedHashBefore,
                productionSceneSha256After = protectedHashAfter,
                sourceSceneUnchanged = true,
                protectedProductionSceneUnchanged = true,
                originalEnvironmentRendererCount = original.environmentRenderers,
                cleanProductionEnvironmentRendererCount = clean.environmentRenderers,
                originalVisibleRendererCount = original.visibleRenderers,
                cleanProductionVisibleRendererCount = clean.visibleRenderers,
                urpMaterialSlotRemapCount = original.materialRemaps,
                disabledProductionObjectCount = clean.disabledObjects.Length,
                disabledProductionObjects = clean.disabledObjects,
                cameraProjection = "Orthographic",
                cameraPosition = ReviewCameraPosition,
                cameraEulerAngles = ReviewCameraEuler,
                cameraOrthographicSize = ReviewOrthographicSize,
                gameplayMarkersVisible = false,
                gameplayConnectionState =
                    "NOT_STARTED_BY_DESIGN_PENDING_USER_ENVIRONMENT_CONFIRMATION",
                executable = executable,
                launcher = launcher,
                result = report.summary.result.ToString(),
                buildSeconds = timer.Elapsed.TotalSeconds,
                buildBytes = buildFiles.Sum(path => new FileInfo(path).Length),
                buildFileCount = buildFiles.Length,
                errors = report.summary.totalErrors,
                warnings = report.summary.totalWarnings,
                notes =
                    "Review-only two-scene Windows Player. No bridge is started and no gameplay binding is written. " +
                    "The third frame contains review annotations rendered at runtime only."
            };
            WriteJson(
                Path.Combine(outputDirectory, "NO328_ORIGINAL_RESTORE_BUILD.json"), manifest);
            WriteJson(
                Path.Combine(EvidenceDirectory(), "NO328_ORIGINAL_RESTORE_BUILD.json"), manifest);
            Debug.Log("[NO328_ORIGINAL_RESTORE_WINDOWS_READY] " + executable);
        }

        private static SceneBuildResult BuildOriginalReferenceScene(
            string sourceHash, string protectedHash)
        {
            RecopyScene(SourceScene, OriginalReviewScene);
            Scene scene = EditorSceneManager.OpenScene(OriginalReviewScene, OpenSceneMode.Single);
            GameObject[] authoredRoots = scene.GetRootGameObjects();
            var wrapper = new GameObject(EnvironmentRootName);
            foreach (GameObject root in authoredRoots)
                root.transform.SetParent(wrapper.transform, true);

            DisableAuthorCamerasAndListeners(wrapper.transform);
            int remaps = RemapOriginalMaterials(wrapper.transform);
            ConfigureLighting(wrapper.transform);
            Camera camera = CreateReviewCamera("NO328 原场景审阅镜头");
            NO328OriginalEnvironmentReviewCapture capture =
                CreateCapture(camera, NO328OriginalEnvironmentReviewCapture.OriginalStage,
                    Path.GetFileNameWithoutExtension(ProductionCleanScene), sourceHash, protectedHash);
            capture.gameplayMarkersVisible = false;

            int rendererCount = wrapper.GetComponentsInChildren<Renderer>(true).Length;
            int visibleCount = CountVisibleRenderers(wrapper.transform);
            RequireRendererParity("original reference", rendererCount, visibleCount);
            SaveScene(scene, OriginalReviewScene);
            return new SceneBuildResult
            {
                scene = scene,
                environment = wrapper.transform,
                camera = camera,
                environmentRenderers = rendererCount,
                visibleRenderers = visibleCount,
                materialRemaps = remaps
            };
        }

        private static SceneBuildResult BuildCleanProductionScene(
            string sourceHash, string protectedHash)
        {
            RecopyScene(ProtectedProductionScene, ProductionCleanScene);
            Scene scene = EditorSceneManager.OpenScene(ProductionCleanScene, OpenSceneMode.Single);
            GameObject production = scene.GetRootGameObjects().FirstOrDefault(root =>
                string.Equals(root.name, ProductionRootName, StringComparison.Ordinal));
            if (production == null)
                throw new InvalidDataException("Protected production root is missing.");
            Transform environment = production.transform.Find(EnvironmentRootName);
            if (environment == null)
                throw new InvalidDataException("Protected production environment root is missing.");

            var disabled = new List<string>();
            foreach (Transform child in production.transform)
            {
                if (child == environment) continue;
                if (child.gameObject.activeSelf)
                {
                    child.gameObject.SetActive(false);
                    disabled.Add(TransformPath(child));
                }
            }
            foreach (GameObject root in scene.GetRootGameObjects())
            {
                if (root == production) continue;
                if (root.activeSelf)
                {
                    root.SetActive(false);
                    disabled.Add(root.name);
                }
            }

            DisableAuthorCamerasAndListeners(environment);
            ConfigureLighting(environment);
            Camera camera = CreateReviewCamera("NO328 干净生产副本审阅镜头");
            NO328OriginalEnvironmentReviewCapture capture =
                CreateCapture(camera, NO328OriginalEnvironmentReviewCapture.ProductionStage,
                    string.Empty, sourceHash, protectedHash);
            capture.gameplayMarkersVisible = false;

            BindingRecord[] bindings = CreateBindingRecords(environment);
            ConfigureReviewAnnotations(capture, bindings);

            int rendererCount = environment.GetComponentsInChildren<Renderer>(true).Length;
            int visibleCount = CountVisibleRenderers(environment);
            RequireRendererParity("clean production", rendererCount, visibleCount);
            SaveScene(scene, ProductionCleanScene);
            return new SceneBuildResult
            {
                scene = scene,
                environment = environment,
                camera = camera,
                environmentRenderers = rendererCount,
                visibleRenderers = visibleCount,
                disabledObjects = disabled.OrderBy(value => value, StringComparer.Ordinal).ToArray(),
                bindings = bindings
            };
        }

        private static void ConfigureReviewAnnotations(
            NO328OriginalEnvironmentReviewCapture capture, BindingRecord[] bindings)
        {
            BindingRecord attacker = bindings.First(value => value.bindingId == "ATTACKER_BASE");
            BindingRecord tower = bindings.First(value => value.bindingId == "ACTIVE_TOWER");
            BindingRecord core = bindings.First(value => value.bindingId == "DEFENDER_CORE");
            BindingRecord garrison = bindings.First(value => value.bindingId == "GARRISON");
            BindingRecord reserve = bindings.First(value => value.bindingId == "RESERVE");
            BindingRecord exit = bindings.First(value => value.bindingId == "ATTACKER_EXIT");

            capture.annotations = new[]
            {
                Annotation("ATTACKER_BASE", "我方小型基地（候选）", attacker.worldPosition,
                    new Color(0.18f, 0.73f, 1f, 1f), new Vector2(-205f, -62f)),
                Annotation("ATTACKER_EXIT", "真实道路出口（候选）", exit.worldPosition,
                    new Color(0.24f, 0.88f, 1f, 1f), new Vector2(-220f, 34f)),
                Annotation("ACTIVE_TOWER", "活动防御塔（原对象）", tower.worldPosition,
                    new Color(1f, 0.73f, 0.16f, 1f), new Vector2(-105f, 96f)),
                Annotation("DEFENDER_CORE", "敌方核心建筑（候选）", core.worldPosition,
                    new Color(1f, 0.30f, 0.28f, 1f), new Vector2(22f, -70f)),
                Annotation("GARRISON", "守军区域（候选）", garrison.worldPosition,
                    new Color(1f, 0.48f, 0.30f, 1f), new Vector2(30f, 74f)),
                Annotation("RESERVE", "支援区域（候选）", reserve.worldPosition,
                    new Color(0.95f, 0.65f, 0.34f, 1f), new Vector2(28f, 28f))
            };

            // Review arrows only. They are deliberately not saved as scene
            // geometry and are not a navigation contract.
            capture.mainRouteWorldPoints = new[]
            {
                new Vector3(11.87f, 4f, 0f),
                new Vector3(0.87f, 4f, -7f),
                new Vector3(-19.13f, 4f, -9f),
                new Vector3(-22.13f, 4f, -10.6f),
                new Vector3(-27.13f, 4f, -9f),
                new Vector3(-37.13f, 4f, -9f),
                new Vector3(-59.13f, 4f, -11f),
                new Vector3(-61.13f, 4f, -37f),
                new Vector3(-61.13f, 4f, -53f),
                new Vector3(-47.13f, 4f, -70f)
            };
            capture.flankRouteWorldPoints = new[]
            {
                new Vector3(11.87f, 4f, 0f),
                new Vector3(10.87f, 4f, -21f),
                new Vector3(2.87f, 4f, -47f),
                new Vector3(-9.13f, 4f, -49f),
                new Vector3(-47.13f, 4f, -70f)
            };
        }

        private static NO328ReviewAnnotation Annotation(
            string id, string label, Vector3 position, Color color, Vector2 offset)
        {
            return new NO328ReviewAnnotation
            {
                id = id,
                label = label,
                worldPosition = WithReviewHeight(position),
                color = color,
                labelOffset = offset
            };
        }

        private static Vector3 WithReviewHeight(Vector3 position)
        {
            position.y = Mathf.Max(position.y + 5f, 4f);
            return position;
        }

        private static BindingRecord[] CreateBindingRecords(Transform environment)
        {
            return new[]
            {
                Binding(environment, "ATTACKER_BASE", "Towers/TB_Barracks_Lvl3",
                    "原场景现存的小型完整建筑及其周边，作为进攻基地候选。",
                    "尚未写入 Simulation；需用户确认攻守方向，并为真实占地补充导航 footprint。"),
                BindingAtPoint("ATTACKER_EXIT", "Ground/真实道路邻近点",
                    new Vector3(11.87f, 0f, 0f),
                    "进攻基地外侧的真实道路 Ground 候选出口。",
                    "不是新增场景物；正式绑定前必须在 Player 中核验落地、宽度和不穿楼。"),
                Binding(environment, "DEFENDER_CORE", "Towers/TB_Barracks_Lvl4B",
                    "原场景现存的较大完整建筑，作为防守核心候选。",
                    "尚未写入 Simulation；核心生命、点击与攻击站位将在用户确认后统一绑定。"),
                Binding(environment, "ACTIVE_TOWER", "Towers/TB_CanonTower_Lvl3",
                    "原场景现存炮塔，作为本轮唯一活动防御塔候选。",
                    "其他装饰塔保持静态，不接入攻击逻辑。"),
                BindingAtPoint("GARRISON", "Ground/塔后真实道路邻近点",
                    new Vector3(-6.13f, 0f, -7f),
                    "塔后道路与桥头附近的守军区域候选。",
                    "正式绑定前需核验道路、LOS、空间与现有导航障碍。"),
                BindingAtPoint("RESERVE", "Ground/核心外侧道路邻近点",
                    new Vector3(-45.13f, 0f, -62f),
                    "核心外侧道路的支援区域候选。",
                    "正式绑定前需核验与建筑真实 bounds 的间距。")
            };
        }

        private static BindingRecord Binding(
            Transform environment, string id, string path, string purpose, string caveat)
        {
            Transform target = environment.Find(path);
            if (target == null) throw new InvalidDataException("Binding object missing: " + path);
            Renderer[] renderers = target.GetComponentsInChildren<Renderer>(true);
            Bounds bounds = BoundsFor(renderers, target.position);
            return new BindingRecord
            {
                bindingId = id,
                sourceHierarchyPath = EnvironmentRootName + "/" + path,
                worldPosition = target.position,
                rendererCount = renderers.Length,
                rendererBoundsCenter = bounds.center,
                rendererBoundsSize = bounds.size,
                purpose = purpose,
                caveat = caveat
            };
        }

        private static BindingRecord BindingAtPoint(
            string id, string path, Vector3 position, string purpose, string caveat)
        {
            return new BindingRecord
            {
                bindingId = id,
                sourceHierarchyPath = path,
                worldPosition = position,
                rendererCount = 0,
                rendererBoundsCenter = position,
                rendererBoundsSize = Vector3.zero,
                purpose = purpose,
                caveat = caveat
            };
        }

        private static Bounds BoundsFor(Renderer[] renderers, Vector3 fallback)
        {
            if (renderers == null || renderers.Length == 0) return new Bounds(fallback, Vector3.zero);
            Bounds bounds = renderers[0].bounds;
            for (int index = 1; index < renderers.Length; index++) bounds.Encapsulate(renderers[index].bounds);
            return bounds;
        }

        private static void WriteBindingTable(BindingRecord[] bindings)
        {
            var table = new BindingTable
            {
                generatedAtUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                bindings = bindings,
                routeReviewNotes = new[]
                {
                    "蓝线和黄线只存在于第三张运行时审阅截图，不是场景几何、导航或正式路线。",
                    "蓝线经过真实 Bridge (2)，黄线经过真实 Bridge (1)；两者由当前 canonical 导航证明可达。",
                    "当前寻路不含道路偏好，长直线会切过开放地或道路肩，不能声称全程沿路；最终路线必须在用户确认后校准道路中心线。",
                    "塔不是核心硬锁；当前 canonical 只读检查存在绕塔到核心区域的可达路径。",
                    "现有 canonical 尚未自动包含两个候选 Barracks 的真实 footprint，正式接入前必须补齐。"
                }
            };
            WriteJson(Path.Combine(EvidenceDirectory(), "NO328_PROVISIONAL_BINDING_TABLE.json"), table);
        }

        private static NO328OriginalEnvironmentReviewCapture CreateCapture(
            Camera camera, string stage, string nextSceneName, string sourceHash, string protectedHash)
        {
            GameObject root = new GameObject("NO328 原环境恢复审阅运行时（不连接玩法）");
            var capture = root.AddComponent<NO328OriginalEnvironmentReviewCapture>();
            capture.stage = stage;
            capture.nextSceneName = nextSceneName;
            capture.reviewCamera = camera;
            capture.chineseFont = AssetDatabase.LoadAssetAtPath<Font>(FontPath);
            capture.sourceSceneSha256 = sourceHash;
            capture.productionSceneSha256 = protectedHash;
            return capture;
        }

        private static Camera CreateReviewCamera(string name)
        {
            GameObject cameraObject = new GameObject(name);
            cameraObject.tag = "MainCamera";
            cameraObject.transform.position = ReviewCameraPosition;
            cameraObject.transform.rotation = Quaternion.Euler(ReviewCameraEuler);
            Camera camera = cameraObject.AddComponent<Camera>();
            camera.orthographic = true;
            camera.orthographicSize = ReviewOrthographicSize;
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = new Color(0.52f, 0.70f, 0.81f);
            camera.nearClipPlane = 0.1f;
            camera.farClipPlane = 450f;
            camera.allowHDR = false;
            camera.allowMSAA = true;
            cameraObject.AddComponent<AudioListener>();
            UniversalAdditionalCameraData additional =
                cameraObject.AddComponent<UniversalAdditionalCameraData>();
            additional.renderPostProcessing = false;
            additional.antialiasing = AntialiasingMode.SubpixelMorphologicalAntiAliasing;
            return camera;
        }

        private static void ConfigureLighting(Transform environment)
        {
            RenderSettings.skybox = null;
            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = new Color(0.68f, 0.80f, 0.88f);
            RenderSettings.ambientEquatorColor = new Color(0.49f, 0.58f, 0.51f);
            RenderSettings.ambientGroundColor = new Color(0.24f, 0.27f, 0.22f);
            RenderSettings.ambientIntensity = 1f;
            // The protected production fog range is tuned for the close battle
            // camera (ortho 28, about 125 world units from the focus).  Applying
            // that range to the full-map audit camera washes the entire authored
            // scene out.  Full-map review disables fog only in these two derived
            // evidence scenes; source materials, lighting and scene assets stay
            // unchanged.
            RenderSettings.fog = false;
            RenderSettings.fogMode = FogMode.Linear;
            RenderSettings.fogColor = new Color(0.70f, 0.79f, 0.82f);
            RenderSettings.fogStartDistance = 130f;
            RenderSettings.fogEndDistance = 260f;

            Light[] lights = environment.GetComponentsInChildren<Light>(true)
                .Where(light => light.type == LightType.Directional).ToArray();
            if (lights.Length == 0)
            {
                GameObject lightObject = new GameObject("NO328 Unified Daylight", typeof(Light));
                lightObject.transform.SetParent(environment, false);
                lights = new[] { lightObject.GetComponent<Light>() };
            }
            Light main = lights[0];
            main.enabled = true;
            main.transform.rotation = Quaternion.Euler(48f, -36f, 0f);
            main.color = new Color(1f, 0.95f, 0.84f);
            main.intensity = 1.08f;
            main.shadows = LightShadows.Soft;
            main.shadowStrength = 0.72f;
            RenderSettings.sun = main;
            for (int index = 1; index < lights.Length; index++)
            {
                lights[index].enabled = true;
                lights[index].shadows = LightShadows.None;
                lights[index].intensity = Mathf.Min(lights[index].intensity, 0.22f);
            }
        }

        private static int RemapOriginalMaterials(Transform environment)
        {
            Material environmentMaterial = LoadAsset<Material>(EnvironmentMaterial);
            Material structuresMaterial = LoadAsset<Material>(StructuresMaterial);
            Material towersMaterial = LoadAsset<Material>(TowersMaterial);
            int remaps = 0;
            foreach (Renderer renderer in environment.GetComponentsInChildren<Renderer>(true))
            {
                Material[] materials = renderer.sharedMaterials;
                bool changed = false;
                for (int index = 0; index < materials.Length; index++)
                {
                    Material replacement = ReplacementFor(
                        materials[index], environmentMaterial, structuresMaterial, towersMaterial);
                    if (replacement == null || replacement == materials[index]) continue;
                    materials[index] = replacement;
                    remaps++;
                    changed = true;
                }
                if (changed) renderer.sharedMaterials = materials;
            }
            return remaps;
        }

        private static Material ReplacementFor(
            Material source, Material environment, Material structures, Material towers)
        {
            if (source == null) return null;
            string name = source.name;
            if (name.StartsWith("Environment", StringComparison.Ordinal)) return environment;
            if (name.StartsWith("Structures", StringComparison.Ordinal)) return structures;
            if (name.StartsWith("Towers_Violet", StringComparison.Ordinal)) return towers;
            return null;
        }

        private static void DisableAuthorCamerasAndListeners(Transform environment)
        {
            foreach (Camera camera in environment.GetComponentsInChildren<Camera>(true))
                camera.enabled = false;
            foreach (AudioListener listener in environment.GetComponentsInChildren<AudioListener>(true))
                listener.enabled = false;
        }

        private static int CountVisibleRenderers(Transform environment)
        {
            return environment.GetComponentsInChildren<Renderer>(true)
                .Count(renderer => renderer.enabled && renderer.gameObject.activeInHierarchy);
        }

        private static void RequireRendererParity(string label, int total, int visible)
        {
            if (total != 519 || visible != 519)
                throw new InvalidDataException(
                    label + " must preserve 519 visible environment renderers; total=" +
                    total + " visible=" + visible);
        }

        private static void RecopyScene(string source, string destination)
        {
            if (AssetDatabase.LoadAssetAtPath<SceneAsset>(destination) != null)
                AssetDatabase.DeleteAsset(destination);
            if (!AssetDatabase.CopyAsset(source, destination))
                throw new IOException("Unable to copy scene: " + source + " -> " + destination);
            AssetDatabase.ImportAsset(destination, ImportAssetOptions.ForceSynchronousImport);
        }

        private static void SaveScene(Scene scene, string path)
        {
            EditorSceneManager.MarkSceneDirty(scene);
            if (!EditorSceneManager.SaveScene(scene, path))
                throw new IOException("Unable to save review scene: " + path);
            AssetDatabase.SaveAssets();
        }

        private static void ValidateInputs()
        {
            string[] paths =
            {
                SourceScene, ProtectedProductionScene, FontPath,
                EnvironmentMaterial, StructuresMaterial, TowersMaterial
            };
            foreach (string path in paths)
                if (AssetDatabase.LoadMainAssetAtPath(path) == null)
                    throw new FileNotFoundException("Required review input missing: " + path);
        }

        private static void EnsureFolders()
        {
            Directory.CreateDirectory(AssetAbsolute(GeneratedRoot));
            Directory.CreateDirectory(AssetAbsolute(GeneratedScenes));
            Directory.CreateDirectory(EvidenceDirectory());
            AssetDatabase.Refresh();
        }

        private static T LoadAsset<T>(string path) where T : UnityEngine.Object
        {
            T asset = AssetDatabase.LoadAssetAtPath<T>(path);
            if (asset == null) throw new FileNotFoundException("Asset missing: " + path);
            return asset;
        }

        private static string WriteLauncher(string outputDirectory)
        {
            string launcher = Path.Combine(outputDirectory, "Start_NO328_ORIGINAL_RESTORE_REVIEW.cmd");
            string text =
                "@echo off\r\n" +
                "setlocal\r\n" +
                "if not exist \"%~dp0Evidence\" mkdir \"%~dp0Evidence\"\r\n" +
                "start \"Strategy Defense - NO328 原环境恢复审阅\" /wait \"%~dp0StrategyDefenseNO328OriginalRestoreReview.exe\" " +
                "-screen-width 1280 -screen-height 720 -screen-fullscreen 0 " +
                "-originalRestoreEvidenceDir \"%~dp0Evidence\"\r\n" +
                "endlocal\r\n";
            File.WriteAllText(launcher, text, new UTF8Encoding(false));
            return launcher;
        }

        private static string TransformPath(Transform transform)
        {
            var names = new List<string>();
            Transform cursor = transform;
            while (cursor != null)
            {
                names.Add(cursor.name);
                cursor = cursor.parent;
            }
            names.Reverse();
            return string.Join("/", names);
        }

        private static string EvidenceDirectory()
        {
            return Path.Combine(ProjectRoot(), "Evidence", "NO328OriginalEnvironmentRestoreReview");
        }

        private static string ProjectRoot()
        {
            return Directory.GetParent(Application.dataPath)?.FullName
                   ?? throw new InvalidOperationException("Unable to resolve project root.");
        }

        private static string AssetAbsolute(string assetPath)
        {
            return Path.Combine(ProjectRoot(), assetPath.Replace('/', Path.DirectorySeparatorChar));
        }

        private static string Sha256(string path)
        {
            using (SHA256 algorithm = SHA256.Create())
            using (FileStream stream = File.OpenRead(path))
                return string.Concat(algorithm.ComputeHash(stream)
                    .Select(value => value.ToString("x2", CultureInfo.InvariantCulture)));
        }

        private static void WriteJson(string path, object value)
        {
            string directory = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
            File.WriteAllText(path, JsonUtility.ToJson(value, true) + Environment.NewLine,
                new UTF8Encoding(false));
        }
    }
}
