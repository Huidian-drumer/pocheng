using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using StrategyDefense.G45;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.SceneManagement;

namespace StrategyDefense.G45.Editor
{
    /// <summary>
    /// Produces the independent MAP01_FRONTIER_VILLAGE presentation project.
    /// TypeScript remains the gameplay authority. This builder only creates the
    /// terrain, licensed art presentation, read-only snapshot consumers, UI and
    /// the standalone player needed to exercise the live bridge.
    ///
    /// The frozen V1 character assets and third-party source packages are inputs.
    /// Every authored asset is isolated beneath StrategyDefense/G45/Generated.
    /// </summary>
    public static class G45ProductionBuilder
    {
        public const string ProductionScenePath =
            "Assets/StrategyDefense/G45/Generated/Scenes/MAP01_FRONTIER_VILLAGE_PRODUCTION.unity";

        private const string G45Root = "Assets/StrategyDefense/G45";
        private const string GeneratedRoot = G45Root + "/Generated";
        private const string ScenesRoot = GeneratedRoot + "/Scenes";
        private const string MaterialsRoot = GeneratedRoot + "/Materials";
        private const string MeshesRoot = GeneratedRoot + "/Meshes";
        private const string TerrainRoot = GeneratedRoot + "/Terrain";

        private const string ToonyRoot = "Assets/ToonyTinyPeople/TT_RTS/TT_RTS_Standard";
        private const string BuildingRoot = ToonyRoot + "/models/buildings";
        private const string BannerPrefabRoot = ToonyRoot + "/prefabs/banners";
        private const string CharacterPrefabRoot = "Assets/StrategyDefense/V1Characters/Generated/Prefabs";
        private const string FrozenPipelinePath =
            "Assets/StrategyDefense/V1Characters/Generated/Settings/V1_CHARACTER_MOBILE_URP.asset";
        private const string NatureRoot = G45Root + "/ThirdParty/QuaterniusNature/Models";
        private const string ChineseFontPath = G45Root + "/ThirdParty/NotoSansSC/NotoSansCJKsc-Regular.otf";

        private const float WorldScale = G45MapCoordinateAdapter.WorldScale;
        private const float GameplayOriginX = G45MapCoordinateAdapter.GameplayOriginX;
        private const float GameplayOriginY = G45MapCoordinateAdapter.GameplayOriginY;

        private static readonly Dictionary<string, Material> Materials = new Dictionary<string, Material>();
        private static readonly Dictionary<string, Material> ConvertedMaterials = new Dictionary<string, Material>();

        private static Terrain productionTerrain;
        private static Mesh annulusMesh;
        private static Font bundledChineseFont;
        private static int buildingCount;
        private static int fenceCount;
        private static int treeCount;
        private static int rockCount;
        private static int bushCount;

        private readonly struct GameRect
        {
            public readonly float x;
            public readonly float y;
            public readonly float width;
            public readonly float height;

            public GameRect(float x, float y, float width, float height)
            {
                this.x = x;
                this.y = y;
                this.width = width;
                this.height = height;
            }

            public float CenterX => x + width * 0.5f;
            public float CenterY => y + height * 0.5f;
        }

        private sealed class ObjectiveSpec
        {
            public readonly string id;
            public readonly float x;
            public readonly float y;
            public readonly float radius;

            public ObjectiveSpec(string id, float x, float y, float radius)
            {
                this.id = id;
                this.x = x;
                this.y = y;
                this.radius = radius;
            }
        }

        private sealed class RallySpec
        {
            public readonly string id;
            public readonly float x;
            public readonly float y;
            public readonly float radius;

            public RallySpec(string id, float x, float y, float radius)
            {
                this.id = id;
                this.x = x;
                this.y = y;
                this.radius = radius;
            }
        }

        [Serializable]
        private sealed class BuildEvidence
        {
            public string capturedAt;
            public string engineVersion;
            public string scene;
            public string result;
            public double sceneGenerationSeconds;
            public double buildSeconds;
            public long buildReportBytes;
            public long directoryBytes;
            public int fileCount;
            public int errors;
            public int warnings;
            public string executable;
            public string coordinateMapping;
            public string northOrientation;
            public int authoredBuildings;
            public int authoredFenceSegments;
            public int authoredTrees;
            public int authoredRocks;
            public int authoredBushes;
            public bool bridgeBundled;
            public string bridgeBundle;
            public string[] frozenCharacterPrefabs;
            public string[] primaryArtSources;
            public string notes;
        }

        private static readonly GameRect[] FenceRects =
        {
            new GameRect(385f, 255f, 125f, 18f),
            new GameRect(865f, 255f, 145f, 18f),
            new GameRect(1110f, 285f, 18f, 125f),
            new GameRect(1110f, 510f, 18f, 110f),
            new GameRect(1110f, 730f, 18f, 70f),
            new GameRect(430f, 820f, 140f, 18f),
            new GameRect(700f, 820f, 90f, 18f),
            new GameRect(900f, 820f, 140f, 18f),
            new GameRect(365f, 300f, 18f, 100f),
            new GameRect(365f, 500f, 18f, 70f),
            new GameRect(365f, 660f, 18f, 125f)
        };

        private static readonly ObjectiveSpec[] ObjectiveSpecs =
        {
            new ObjectiveSpec("COMMAND", 755f, 505f, 72f),
            new ObjectiveSpec("BARRACKS", 630f, 320f, 60f),
            new ObjectiveSpec("WORKSHOP", 950f, 520f, 60f),
            new ObjectiveSpec("GRANARY", 620f, 680f, 60f)
        };

        private static readonly RallySpec[] RallySpecs =
        {
            new RallySpec("NORTH_RALLY", 500f, 85f, 58f),
            new RallySpec("EAST_RALLY", 1270f, 420f, 62f),
            new RallySpec("SOUTH_RALLY", 770f, 1000f, 58f),
            new RallySpec("WEST_RALLY", 250f, 600f, 60f)
        };

        [MenuItem("Strategy Defense/G45/Create Frontier Village Production Scene")]
        public static void CreateProductionSceneOnly()
        {
            Stopwatch timer = Stopwatch.StartNew();
            GenerateProductionScene();
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            timer.Stop();
            UnityEngine.Debug.Log("[G45_SCENE_READY] " + ProductionScenePath + " in " +
                                  timer.Elapsed.TotalSeconds.ToString("F2") + "s");
        }

        [MenuItem("Strategy Defense/G45/Build Windows Player")]
        public static void BuildWindows()
        {
            if (!EditorUserBuildSettings.SwitchActiveBuildTarget(
                    BuildTargetGroup.Standalone,
                    BuildTarget.StandaloneWindows64))
            {
                throw new InvalidOperationException("Unable to switch G45 production project to Windows x86_64.");
            }

            Stopwatch sceneTimer = Stopwatch.StartNew();
            GenerateProductionScene();
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            sceneTimer.Stop();

            string projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            string outputDirectory = Path.Combine(projectRoot, "Builds", "G45Windows");
            Directory.CreateDirectory(outputDirectory);
            string executable = Path.Combine(outputDirectory, "StrategyDefenseG45.exe");

            Stopwatch buildTimer = Stopwatch.StartNew();
            BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { ProductionScenePath },
                locationPathName = executable,
                target = BuildTarget.StandaloneWindows64,
                targetGroup = BuildTargetGroup.Standalone,
                options = BuildOptions.None
            });
            buildTimer.Stop();

            string bundledBridge = BundleGameplayBridge(outputDirectory);
            WriteWindowsLauncher(outputDirectory);

            string[] files = Directory.Exists(outputDirectory)
                ? Directory.GetFiles(outputDirectory, "*", SearchOption.AllDirectories)
                : Array.Empty<string>();
            var evidence = new BuildEvidence
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                scene = ProductionScenePath,
                result = report.summary.result.ToString(),
                sceneGenerationSeconds = sceneTimer.Elapsed.TotalSeconds,
                buildSeconds = buildTimer.Elapsed.TotalSeconds,
                buildReportBytes = (long)report.summary.totalSize,
                directoryBytes = files.Sum(path => new FileInfo(path).Length),
                fileCount = files.Length,
                errors = report.summary.totalErrors,
                warnings = report.summary.totalWarnings,
                executable = executable,
                coordinateMapping = "worldX=(gameX-750)*0.035; worldZ=(540-gameY)*0.035; worldY=Terrain.SampleHeight+0.04",
                northOrientation = "Gameplay north (-gameY) maps to world +Z",
                authoredBuildings = buildingCount,
                authoredFenceSegments = fenceCount,
                authoredTrees = treeCount,
                authoredRocks = rockCount,
                authoredBushes = bushCount,
                bridgeBundled = !string.IsNullOrEmpty(bundledBridge),
                bridgeBundle = string.IsNullOrEmpty(bundledBridge) ? "NOT_AVAILABLE" : bundledBridge,
                frozenCharacterPrefabs = new[]
                {
                    "CHAR_Infantry_V1", "CHAR_Spearman_V1", "CHAR_Archer_V1", "CHAR_Shield_V1"
                },
                primaryArtSources = new[]
                {
                    "Toony Tiny RTS Set (V1 primary)",
                    "Quaternius Stylized Nature MegaKit CC0 (supporting nature)"
                },
                notes = "Production player is non-development. Scene objects are presentation-only; authoritative gameplay remains in the TypeScript sidecar. No frozen V1 character asset is regenerated or modified."
            };
            string json = JsonUtility.ToJson(evidence, true);
            File.WriteAllText(Path.Combine(outputDirectory, "G45_WINDOWS_BUILD.json"), json);
            string evidenceDirectory = GetEvidenceDirectory();
            Directory.CreateDirectory(evidenceDirectory);
            File.WriteAllText(Path.Combine(evidenceDirectory, "G45_WINDOWS_BUILD.json"), json);

            if (report.summary.result != BuildResult.Succeeded)
            {
                throw new InvalidOperationException(
                    "G45 Windows build failed: " + report.summary.result + "; errors=" + report.summary.totalErrors);
            }

            UnityEngine.Debug.Log("[G45_WINDOWS_BUILD_SUCCESS] " + executable);
        }

        private static void GenerateProductionScene()
        {
            ValidateInputs();
            ResetGeneratedAssets();
            ConfigureProject();
            CreateMaterialsAndMeshes();

            buildingCount = 0;
            fenceCount = 0;
            treeCount = 0;
            rockCount = 0;
            bushCount = 0;

            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            scene.name = "MAP01_FRONTIER_VILLAGE_PRODUCTION";
            GameObject root = new GameObject("MAP01_FRONTIER_VILLAGE_PRODUCTION");

            ConfigureLighting(root.transform);
            productionTerrain = CreateTerrain(root.transform);
            BuildVillage(root.transform);
            BuildPalisades(root.transform);
            BuildNature(root.transform);

            G45ObjectivePresenter[] objectives = BuildObjectives(root.transform);
            G45DeploymentZonePresenter[] rallies = BuildDeploymentZones(root.transform);
            Camera camera = BuildCamera(root.transform);
            BuildRuntime(root, camera, objectives, rallies);

            EditorSceneManager.SaveScene(scene, ProductionScenePath);
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ProductionScenePath, true) };
            AssetDatabase.SaveAssets();
        }

        private static void ValidateInputs()
        {
            string[] required =
            {
                FrozenPipelinePath,
                CharacterPrefabRoot + "/CHAR_Infantry_V1.prefab",
                CharacterPrefabRoot + "/CHAR_Spearman_V1.prefab",
                CharacterPrefabRoot + "/CHAR_Archer_V1.prefab",
                CharacterPrefabRoot + "/CHAR_Shield_V1.prefab",
                BuildingRoot + "/TownHall.FBX",
                BuildingRoot + "/Barracks.FBX",
                BuildingRoot + "/Workshop.FBX",
                BuildingRoot + "/Granary.FBX",
                BuildingRoot + "/House.FBX",
                BuildingRoot + "/Market.FBX",
                BuildingRoot + "/Stables.FBX",
                BuildingRoot + "/Blacksmith.FBX",
                BuildingRoot + "/Farm.FBX",
                BuildingRoot + "/Archery.FBX",
                BuildingRoot + "/LumberMill.FBX",
                BuildingRoot + "/Wall_A_wall.FBX",
                BannerPrefabRoot + "/TT_Banner_Red.prefab",
                NatureRoot + "/CommonTree_1.fbx",
                NatureRoot + "/Pine_1.fbx",
                NatureRoot + "/Rock_Medium_1.fbx",
                NatureRoot + "/Bush_Common.fbx",
                ChineseFontPath
            };
            foreach (string path in required)
            {
                if (AssetDatabase.LoadMainAssetAtPath(path) == null)
                {
                    throw new FileNotFoundException("Missing frozen G45 production input: " + path, path);
                }
            }
        }

        private static void ResetGeneratedAssets()
        {
            if (AssetDatabase.IsValidFolder(GeneratedRoot)) AssetDatabase.DeleteAsset(GeneratedRoot);
            EnsureAssetFolder(G45Root);
            EnsureAssetFolder(GeneratedRoot);
            EnsureAssetFolder(ScenesRoot);
            EnsureAssetFolder(MaterialsRoot);
            EnsureAssetFolder(MeshesRoot);
            EnsureAssetFolder(TerrainRoot);
            Materials.Clear();
            ConvertedMaterials.Clear();
            productionTerrain = null;
            annulusMesh = null;
            bundledChineseFont = null;
        }

        private static void ConfigureProject()
        {
            PlayerSettings.companyName = "Strategy Defense";
            PlayerSettings.productName = "Strategy Defense - 前线村落";
            PlayerSettings.colorSpace = ColorSpace.Linear;
            PlayerSettings.defaultScreenWidth = 1280;
            PlayerSettings.defaultScreenHeight = 720;
            PlayerSettings.fullScreenMode = FullScreenMode.Windowed;
            PlayerSettings.resizableWindow = true;
            PlayerSettings.runInBackground = true;
            PlayerSettings.usePlayerLog = true;
            PlayerSettings.captureSingleScreen = false;
            // The authoritative TypeScript simulation is exposed only on the
            // loopback interface. Production players therefore need explicit
            // permission to use the local HTTP presentation bridge.
            PlayerSettings.insecureHttpOption = InsecureHttpOption.AlwaysAllowed;
            PlayerSettings.SetScriptingBackend(BuildTargetGroup.Standalone, ScriptingImplementation.Mono2x);

            QualitySettings.vSyncCount = 0;
            QualitySettings.shadowDistance = 55f;
            QualitySettings.shadowCascades = 2;
            QualitySettings.antiAliasing = 2;
            QualitySettings.lodBias = 1.15f;
            QualitySettings.maximumLODLevel = 0;
            QualitySettings.realtimeReflectionProbes = false;
            Application.targetFrameRate = 60;

            RenderPipelineAsset pipeline = AssetDatabase.LoadAssetAtPath<RenderPipelineAsset>(FrozenPipelinePath);
            if (pipeline == null) throw new InvalidOperationException("Frozen V1 URP pipeline is unavailable.");
            GraphicsSettings.defaultRenderPipeline = pipeline;
            QualitySettings.renderPipeline = pipeline;
            GraphicsSettings.useScriptableRenderPipelineBatching = true;
        }

        private static void CreateMaterialsAndMeshes()
        {
            Texture2D buildingTexture = AssetDatabase.LoadAssetAtPath<Texture2D>(
                ToonyRoot + "/models/materials/color/Buildings/textures/TT_RTS_Buildings_tan.tga");
            Texture2D bannerBlue = AssetDatabase.LoadAssetAtPath<Texture2D>(
                ToonyRoot + "/models/extras/banners/materials/colors/TT_RTS_Banner_Blue_A.tga");
            Texture2D bannerRed = AssetDatabase.LoadAssetAtPath<Texture2D>(
                ToonyRoot + "/models/extras/banners/materials/colors/TT_RTS_Banner_Red.tga");

            Materials["Building"] = CreateLitMaterial("MAT_G45_Building_Tan", Color.white, buildingTexture, 0.02f);
            Materials["BannerBlue"] = CreateLitMaterial("MAT_G45_Banner_Blue", Color.white, bannerBlue, 0.02f);
            Materials["BannerRed"] = CreateLitMaterial("MAT_G45_Banner_Red", Color.white, bannerRed, 0.02f);
            Materials["Ring"] = CreateTransparentMaterial(
                "MAT_G45_Readability_Ring",
                new Color(0.95f, 0.30f, 0.18f, 0.62f));
            Materials["DeploymentRing"] = CreateTransparentMaterial(
                "MAT_G45_Deployment_Ring",
                new Color(0.12f, 0.68f, 1f, 0.55f));
            Materials["LabelBack"] = CreateTransparentMaterial(
                "MAT_G45_Label_Back",
                new Color(0.02f, 0.05f, 0.07f, 0.72f));

            Texture2D grass = CreateTerrainTexture(
                "TEX_G45_Grass",
                new Color(0.34f, 0.55f, 0.24f),
                new Color(0.47f, 0.66f, 0.31f),
                11.4f);
            Texture2D dirt = CreateTerrainTexture(
                "TEX_G45_Dirt",
                new Color(0.49f, 0.32f, 0.17f),
                new Color(0.68f, 0.49f, 0.27f),
                8.1f);
            Texture2D plaza = CreateTerrainTexture(
                "TEX_G45_Plaza",
                new Color(0.58f, 0.43f, 0.25f),
                new Color(0.74f, 0.59f, 0.36f),
                15.7f);
            Materials["GrassTexture"] = CreateLitMaterial("MAT_G45_Grass_Aux", Color.white, grass, 0f);
            Materials["DirtTexture"] = CreateLitMaterial("MAT_G45_Dirt_Aux", Color.white, dirt, 0f);
            Materials["PlazaTexture"] = CreateLitMaterial("MAT_G45_Plaza_Aux", Color.white, plaza, 0f);

            annulusMesh = CreateAnnulusMesh(64, 0.80f, 1f);
            AssetDatabase.CreateAsset(annulusMesh, MeshesRoot + "/MESH_G45_Annulus.asset");
            bundledChineseFont = AssetDatabase.LoadAssetAtPath<Font>(ChineseFontPath);
            if (bundledChineseFont == null)
            {
                throw new InvalidOperationException("Bundled Noto Sans SC font could not be loaded: " + ChineseFontPath);
            }
        }

        private static Terrain CreateTerrain(Transform parent)
        {
            var data = new TerrainData
            {
                name = "MAP01_FRONTIER_VILLAGE_TerrainData",
                heightmapResolution = 257,
                alphamapResolution = 256,
                baseMapResolution = 512,
                size = new Vector3(60f, 4f, 46f)
            };
            AssetDatabase.CreateAsset(data, TerrainRoot + "/MAP01_FRONTIER_VILLAGE_TerrainData.asset");

            int heightResolution = data.heightmapResolution;
            float[,] heights = new float[heightResolution, heightResolution];
            for (int z = 0; z < heightResolution; z++)
            {
                for (int x = 0; x < heightResolution; x++)
                {
                    float nx = x / (float)(heightResolution - 1);
                    float nz = z / (float)(heightResolution - 1);
                    float broad = Mathf.PerlinNoise(nx * 2.15f + 4.2f, nz * 2.15f + 9.7f) - 0.5f;
                    float fine = Mathf.PerlinNoise(nx * 7.1f + 11.3f, nz * 7.1f + 2.9f) - 0.5f;
                    float edgeX = Mathf.Abs(nx - 0.5f) * 2f;
                    float edgeZ = Mathf.Abs(nz - 0.5f) * 2f;
                    float edgeRise = Mathf.Pow(Mathf.Max(edgeX, edgeZ), 4f) * 0.020f;
                    heights[z, x] = Mathf.Clamp01(0.100f + broad * 0.012f + fine * 0.0035f + edgeRise);
                }
            }
            data.SetHeights(0, 0, heights);

            TerrainLayer grassLayer = CreateTerrainLayer(
                "TL_G45_Grass",
                AssetDatabase.LoadAssetAtPath<Texture2D>(TerrainRoot + "/TEX_G45_Grass.asset"),
                5.2f);
            TerrainLayer dirtLayer = CreateTerrainLayer(
                "TL_G45_Dirt",
                AssetDatabase.LoadAssetAtPath<Texture2D>(TerrainRoot + "/TEX_G45_Dirt.asset"),
                3.4f);
            TerrainLayer plazaLayer = CreateTerrainLayer(
                "TL_G45_Plaza",
                AssetDatabase.LoadAssetAtPath<Texture2D>(TerrainRoot + "/TEX_G45_Plaza.asset"),
                2.6f);
            data.terrainLayers = new[] { grassLayer, dirtLayer, plazaLayer };
            PaintTerrain(data);

            GameObject terrainObject = Terrain.CreateTerrainGameObject(data);
            terrainObject.name = "MAP01 Terrain - Grass, Roads and Village Plaza";
            terrainObject.transform.SetParent(parent, true);
            terrainObject.transform.position = new Vector3(-30f, -0.4f, -23f);
            Terrain terrain = terrainObject.GetComponent<Terrain>();
            terrain.drawInstanced = true;
            terrain.heightmapPixelError = 7f;
            terrain.basemapDistance = 70f;
            terrain.shadowCastingMode = ShadowCastingMode.On;
            GameObjectUtility.SetStaticEditorFlags(
                terrainObject,
                StaticEditorFlags.BatchingStatic | StaticEditorFlags.OccluderStatic | StaticEditorFlags.OccludeeStatic);
            return terrain;
        }

        private static void PaintTerrain(TerrainData data)
        {
            List<Vector2[]> roads = new List<Vector2[]>
            {
                WorldPolyline((500f, 85f), (515f, 190f), (570f, 265f), (630f, 330f), (700f, 420f), (755f, 505f)),
                WorldPolyline((1270f, 420f), (1160f, 445f), (1050f, 500f), (950f, 520f), (850f, 500f), (755f, 505f)),
                WorldPolyline((770f, 1000f), (755f, 870f), (700f, 780f), (620f, 680f), (665f, 595f), (755f, 505f)),
                WorldPolyline((250f, 600f), (385f, 605f), (500f, 640f), (620f, 680f), (665f, 595f), (755f, 505f)),
                WorldPolyline((630f, 320f), (720f, 405f), (755f, 505f)),
                WorldPolyline((630f, 320f), (780f, 360f), (900f, 430f), (950f, 520f)),
                WorldPolyline((950f, 520f), (840f, 610f), (730f, 655f), (620f, 680f)),
                WorldPolyline((620f, 680f), (690f, 600f), (755f, 505f))
            };

            int resolution = data.alphamapResolution;
            float[,,] weights = new float[resolution, resolution, 3];
            Vector2 command = GameToWorld2(755f, 505f);
            for (int z = 0; z < resolution; z++)
            {
                for (int x = 0; x < resolution; x++)
                {
                    float wx = -30f + x / (float)(resolution - 1) * data.size.x;
                    float wz = -23f + z / (float)(resolution - 1) * data.size.z;
                    Vector2 world = new Vector2(wx, wz);
                    float roadDistance = roads.Min(line => DistanceToPolyline(world, line));
                    float dirtWeight = 1f - Mathf.SmoothStep(0.56f, 1.22f, roadDistance);
                    float plazaDistance = Vector2.Distance(world, command);
                    float plazaWeight = 1f - Mathf.SmoothStep(2.35f, 4.4f, plazaDistance);
                    plazaWeight = Mathf.Max(plazaWeight, 0f);
                    dirtWeight = Mathf.Max(dirtWeight - plazaWeight * 0.72f, 0f);
                    float grassWeight = Mathf.Max(0.001f, 1f - dirtWeight - plazaWeight);
                    float total = grassWeight + dirtWeight + plazaWeight;
                    weights[z, x, 0] = grassWeight / total;
                    weights[z, x, 1] = dirtWeight / total;
                    weights[z, x, 2] = plazaWeight / total;
                }
            }
            data.SetAlphamaps(0, 0, weights);
        }

        private static void BuildVillage(Transform root)
        {
            GameObject village = new GameObject("Central Village - Toony Tiny Production Buildings");
            village.transform.SetParent(root, false);

            PlaceBuilding("Command_TownHall", "TownHall", new GameRect(720f, 550f, 70f, 50f), 180f, village.transform);
            PlaceBuilding("Objective_Barracks", "Barracks", new GameRect(530f, 300f, 70f, 105f), 145f, village.transform);
            PlaceBuilding("Objective_Workshop", "Workshop", new GameRect(980f, 550f, 85f, 85f), 225f, village.transform);
            PlaceBuilding("Objective_Granary", "Granary", new GameRect(535f, 700f, 70f, 75f), 40f, village.transform);

            PlaceBuilding("North_Market", "Market", new GameRect(565f, 205f, 70f, 65f), 165f, village.transform);
            PlaceBuilding("North_LumberMill", "LumberMill", new GameRect(690f, 165f, 80f, 85f), 190f, village.transform);
            PlaceBuilding("East_Blacksmith", "Blacksmith", new GameRect(1000f, 430f, 50f, 40f), 255f, village.transform);
            PlaceBuilding("NorthWest_House", "House", new GameRect(450f, 455f, 85f, 80f), 105f, village.transform);
            PlaceBuilding("NorthEast_Archery", "Archery", new GameRect(790f, 300f, 90f, 95f), 205f, village.transform);
            PlaceBuilding("SouthWest_Farm", "Farm", new GameRect(430f, 710f, 90f, 70f), 35f, village.transform);
            PlaceBuilding("SouthEast_Stables", "Stables", new GameRect(810f, 650f, 95f, 100f), 320f, village.transform);

            // Settlement density comes from the complete functional mix above. No
            // decorative building is added outside an authoritative obstacle, so
            // the approved navigation topology remains visually honest.
        }

        private static void BuildPalisades(Transform root)
        {
            GameObject palisades = new GameObject("Open Armed Village Palisades - Authoritative Obstacle Footprints");
            palisades.transform.SetParent(root, false);
            for (int index = 0; index < FenceRects.Length; index++)
            {
                GameRect rect = FenceRects[index];
                bool horizontal = rect.width >= rect.height;
                float yaw = horizontal ? 0f : 90f;
                PlaceVisualInFootprint(
                    "Palisade_" + (index + 1).ToString("00"),
                    BuildingRoot + "/Wall_A_wall.FBX",
                    rect,
                    yaw,
                    palisades.transform,
                    Materials["Building"],
                    0.94f,
                    true);
                fenceCount += 1;
            }
        }

        private static void BuildNature(Transform root)
        {
            GameObject nature = new GameObject("Quaternius Nature - Clustered Peripheral Boundary");
            nature.transform.SetParent(root, false);

            Vector2[] treeCenters =
            {
                new Vector2(-26f, 19f), new Vector2(-21.5f, 17.5f), new Vector2(-15.5f, 19.2f),
                new Vector2(4.5f, 20f), new Vector2(13f, 18.8f), new Vector2(24f, 18f),
                new Vector2(28f, 12f), new Vector2(27f, -3f), new Vector2(27f, -13f),
                new Vector2(22f, -20f), new Vector2(12f, -21f), new Vector2(-8f, -21f),
                new Vector2(-20f, -20f), new Vector2(-27f, -15f), new Vector2(-28f, -7.5f),
                new Vector2(-28f, 7f)
            };
            string[] treeModels = { "CommonTree_1.fbx", "CommonTree_2.fbx", "Pine_1.fbx", "Pine_2.fbx" };
            for (int cluster = 0; cluster < treeCenters.Length; cluster++)
            {
                int items = cluster % 3 == 0 ? 4 : 3;
                for (int item = 0; item < items; item++)
                {
                    float angle = (cluster * 57f + item * 119f) * Mathf.Deg2Rad;
                    float distance = 0.55f + item * 0.62f;
                    Vector2 position = treeCenters[cluster] + new Vector2(Mathf.Cos(angle), Mathf.Sin(angle)) * distance;
                    string model = treeModels[(cluster + item) % treeModels.Length];
                    GameObject tree = PlaceNature(
                        "TreeCluster_" + cluster.ToString("00") + "_" + item,
                        model,
                        position,
                        3.6f + ((cluster + item) % 4) * 0.34f,
                        (cluster * 37f + item * 71f) % 360f,
                        nature.transform);
                    if (tree != null) treeCount += 1;
                }
            }

            Vector2[] rockPositions =
            {
                new Vector2(-24f, 12f), new Vector2(-18f, 19f), new Vector2(18f, 18.5f),
                new Vector2(27f, 7.5f), new Vector2(26f, -9.5f), new Vector2(16f, -20f),
                new Vector2(-15f, -20.5f), new Vector2(-27f, -11f), new Vector2(-27f, 1.5f),
                new Vector2(23f, -18f), new Vector2(-23f, 18f), new Vector2(7f, 20.5f)
            };
            string[] rockModels = { "Rock_Medium_1.fbx", "Rock_Medium_2.fbx", "Rock_Medium_3.fbx" };
            for (int index = 0; index < rockPositions.Length; index++)
            {
                GameObject rock = PlaceNature(
                    "BoundaryRock_" + index.ToString("00"),
                    rockModels[index % rockModels.Length],
                    rockPositions[index],
                    0.85f + (index % 3) * 0.22f,
                    (index * 83f) % 360f,
                    nature.transform);
                if (rock != null) rockCount += 1;
            }

            Vector2[] bushPositions =
            {
                new Vector2(-22f, 13.5f), new Vector2(-18.5f, 16f), new Vector2(-13f, 18f),
                new Vector2(8f, 18f), new Vector2(17f, 16.5f), new Vector2(24.5f, 12f),
                new Vector2(25f, -1f), new Vector2(24f, -14f), new Vector2(18f, -18.5f),
                new Vector2(8f, -20f), new Vector2(-9f, -19f), new Vector2(-20f, -17f),
                new Vector2(-25f, -12f), new Vector2(-25f, -5f), new Vector2(-25f, 5f),
                new Vector2(-24f, 10f), new Vector2(21f, 19f), new Vector2(27f, 3f)
            };
            for (int index = 0; index < bushPositions.Length; index++)
            {
                string model = index % 4 == 0 ? "Bush_Common_Flowers.fbx" : "Bush_Common.fbx";
                GameObject bush = PlaceNature(
                    "BoundaryBush_" + index.ToString("00"),
                    model,
                    bushPositions[index],
                    0.55f + (index % 3) * 0.10f,
                    (index * 97f) % 360f,
                    nature.transform);
                if (bush != null) bushCount += 1;
            }
        }

        private static G45ObjectivePresenter[] BuildObjectives(Transform root)
        {
            GameObject objectiveRoot = new GameObject("Gameplay Objectives - Read-only Snapshot Presentation");
            objectiveRoot.transform.SetParent(root, false);
            var presenters = new List<G45ObjectivePresenter>();
            foreach (ObjectiveSpec spec in ObjectiveSpecs)
            {
                Vector3 position = WorldPosition(spec.x, spec.y, 0.05f);
                GameObject objective = new GameObject("Objective_" + spec.id);
                objective.transform.SetParent(objectiveRoot.transform, false);
                objective.transform.position = position;

                float radius = spec.radius * WorldScale;
                Renderer ring = CreateRing("Capture Ring", objective.transform, radius, Materials["Ring"]);
                GameObject banner = InstantiateAsset(
                    BannerPrefabRoot + "/TT_Banner_Red.prefab",
                    objective.transform,
                    "Control Banner",
                    position + new Vector3(radius * 0.56f, 0f, radius * 0.26f),
                    Quaternion.Euler(0f, 20f, 0f));
                ScaleAndPlaceToHeight(banner, 2.4f, position.y);
                ApplyMaterial(banner, Materials["BannerRed"]);

                TextMesh label = CreateWorldLabel(
                    objective.transform,
                    G45ObjectivePresenter.ChineseName(spec.id) + "\n敌方控制",
                    new Vector3(0f, 2.2f, 0f));

                BoxCollider hit = objective.AddComponent<BoxCollider>();
                hit.center = new Vector3(0f, 1.75f, 0f);
                hit.size = new Vector3(radius * 1.72f, 3.2f, radius * 1.72f);

                G45ObjectivePresenter presenter = objective.AddComponent<G45ObjectivePresenter>();
                presenter.objectiveId = spec.id;
                presenter.ringRenderer = ring;
                presenter.bannerRenderers = banner.GetComponentsInChildren<Renderer>(true);
                presenter.worldLabel = label;
                presenter.hitCollider = hit;
                presenter.chineseFontAsset = bundledChineseFont;
                presenter.blueBannerMaterial = Materials["BannerBlue"];
                presenter.redBannerMaterial = Materials["BannerRed"];
                presenters.Add(presenter);
            }
            return presenters.ToArray();
        }

        private static G45DeploymentZonePresenter[] BuildDeploymentZones(Transform root)
        {
            GameObject zoneRoot = new GameObject("Four Direction Deployment Zones - Gameplay Coordinates");
            zoneRoot.transform.SetParent(root, false);
            var presenters = new List<G45DeploymentZonePresenter>();
            foreach (RallySpec spec in RallySpecs)
            {
                Vector3 position = WorldPosition(spec.x, spec.y, 0.06f);
                GameObject zone = new GameObject("Deployment_" + spec.id);
                zone.transform.SetParent(zoneRoot.transform, false);
                zone.transform.position = position;
                float radius = spec.radius * WorldScale;
                Renderer ring = CreateRing("Deployment Ring", zone.transform, radius, Materials["DeploymentRing"]);
                TextMesh label = CreateWorldLabel(
                    zone.transform,
                    G45DeploymentZonePresenter.ChineseRally(spec.id),
                    new Vector3(0f, 1.25f, 0f));
                label.gameObject.SetActive(false);
                BoxCollider hit = zone.AddComponent<BoxCollider>();
                hit.center = new Vector3(0f, 0.25f, 0f);
                hit.size = new Vector3(radius * 1.9f, 0.42f, radius * 1.9f);

                G45DeploymentZonePresenter presenter = zone.AddComponent<G45DeploymentZonePresenter>();
                presenter.rallyId = spec.id;
                presenter.ringRenderer = ring;
                presenter.worldLabel = label;
                presenter.hitCollider = hit;
                presenter.chineseFontAsset = bundledChineseFont;
                presenters.Add(presenter);
            }
            return presenters.ToArray();
        }

        private static Camera BuildCamera(Transform root)
        {
            GameObject cameraObject = new GameObject("Main Camera - Orthographic Battle View");
            cameraObject.tag = "MainCamera";
            cameraObject.transform.SetParent(root, false);
            Vector3 target = new Vector3(0f, 0.4f, 0f);
            cameraObject.transform.position = new Vector3(22f, 32f, -28f);
            cameraObject.transform.LookAt(target);

            Camera camera = cameraObject.AddComponent<Camera>();
            camera.orthographic = true;
            camera.orthographicSize = 20f;
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = new Color(0.52f, 0.70f, 0.81f);
            camera.nearClipPlane = 0.1f;
            camera.farClipPlane = 180f;
            camera.allowHDR = false;
            camera.allowMSAA = true;
            cameraObject.AddComponent<AudioListener>();

            UniversalAdditionalCameraData data = cameraObject.AddComponent<UniversalAdditionalCameraData>();
            data.renderPostProcessing = false;
            data.antialiasing = AntialiasingMode.SubpixelMorphologicalAntiAliasing;

            G45CameraController controller = cameraObject.AddComponent<G45CameraController>();
            controller.controlledCamera = camera;
            controller.homeTarget = target;
            controller.battleOrthographicSize = 20f;
            controller.overviewOrthographicSize = 27f;
            controller.minOrthographicSize = 11f;
            controller.maxOrthographicSize = 28f;
            controller.xLimits = new Vector2(-17f, 17f);
            controller.zLimits = new Vector2(-12f, 12f);
            controller.zoomSpeed = 2.2f;
            controller.dragWorldPerPixel = 0.035f;
            return camera;
        }

        private static void BuildRuntime(
            GameObject sceneRoot,
            Camera camera,
            G45ObjectivePresenter[] objectives,
            G45DeploymentZonePresenter[] rallies)
        {
            GameObject runtime = new GameObject("G45 Live Gameplay Presentation Runtime");
            runtime.transform.SetParent(sceneRoot.transform, false);
            GameObject units = new GameObject("Runtime Units - Stable unitId mapping");
            units.transform.SetParent(runtime.transform, false);

            G45MapCoordinateAdapter coordinates = runtime.AddComponent<G45MapCoordinateAdapter>();
            coordinates.terrain = productionTerrain;
            coordinates.visualHeightOffset = 0.04f;

            G45PresentationController presentation = runtime.AddComponent<G45PresentationController>();
            presentation.coordinates = coordinates;
            presentation.unitRoot = units.transform;
            presentation.infantryPrefab = LoadGameObject(CharacterPrefabRoot + "/CHAR_Infantry_V1.prefab");
            presentation.spearmanPrefab = LoadGameObject(CharacterPrefabRoot + "/CHAR_Spearman_V1.prefab");
            presentation.archerPrefab = LoadGameObject(CharacterPrefabRoot + "/CHAR_Archer_V1.prefab");
            presentation.shieldPrefab = LoadGameObject(CharacterPrefabRoot + "/CHAR_Shield_V1.prefab");
            presentation.objectivePresenters = objectives;
            presentation.deploymentZonePresenters = rallies;
            presentation.interpolationSpeed = 12f;

            G45ChineseHud hud = runtime.AddComponent<G45ChineseHud>();
            hud.chineseFontAsset = bundledChineseFont;
            G45RuntimeEvidence evidence = runtime.AddComponent<G45RuntimeEvidence>();
            evidence.videoFramesPerSecond = 8;
            evidence.videoJpegQuality = 72;
            evidence.forceWindowsEvidenceResolution = true;

            G45GameplayBridgeClient bridge = runtime.AddComponent<G45GameplayBridgeClient>();
            bridge.bridgeBaseUrl = "http://127.0.0.1:4319";
            bridge.pollInterval = 0.1f;
            bridge.autoLaunchWindowsSidecar = true;
            bridge.worldCamera = camera;
            bridge.coordinates = coordinates;
            bridge.presentation = presentation;
            bridge.hud = hud;
            bridge.cameraController = camera.GetComponent<G45CameraController>();
            bridge.evidence = evidence;
        }

        private static void ConfigureLighting(Transform parent)
        {
            RenderSettings.skybox = null;
            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = new Color(0.68f, 0.79f, 0.87f);
            RenderSettings.ambientEquatorColor = new Color(0.53f, 0.62f, 0.52f);
            RenderSettings.ambientGroundColor = new Color(0.26f, 0.28f, 0.21f);
            RenderSettings.ambientIntensity = 1f;
            RenderSettings.defaultReflectionMode = DefaultReflectionMode.Custom;
            RenderSettings.reflectionIntensity = 0.35f;
            RenderSettings.fog = true;
            RenderSettings.fogMode = FogMode.Linear;
            RenderSettings.fogColor = new Color(0.69f, 0.77f, 0.78f);
            RenderSettings.fogStartDistance = 54f;
            RenderSettings.fogEndDistance = 104f;

            GameObject lightObject = new GameObject("Main Directional Light - Unified Daylight");
            lightObject.transform.SetParent(parent, false);
            lightObject.transform.rotation = Quaternion.Euler(48f, -34f, 0f);
            Light light = lightObject.AddComponent<Light>();
            light.type = LightType.Directional;
            light.color = new Color(1f, 0.94f, 0.82f);
            light.intensity = 1.12f;
            light.shadows = LightShadows.Soft;
            light.shadowStrength = 0.72f;
            light.shadowBias = 0.055f;
            light.shadowNormalBias = 0.30f;
            light.shadowNearPlane = 0.2f;
            light.renderMode = LightRenderMode.ForcePixel;
            RenderSettings.sun = light;
        }

        private static GameObject PlaceBuilding(
            string name,
            string modelName,
            GameRect footprint,
            float yaw,
            Transform parent,
            float footprintFill = 0.84f)
        {
            GameObject result = PlaceVisualInFootprint(
                name,
                BuildingRoot + "/" + modelName + ".FBX",
                footprint,
                yaw,
                parent,
                Materials["Building"],
                footprintFill,
                true);
            buildingCount += 1;
            return result;
        }

        private static GameObject PlaceVisualInFootprint(
            string name,
            string assetPath,
            GameRect footprint,
            float yaw,
            Transform parent,
            Material overrideMaterial,
            float footprintFill,
            bool addFootprintCollider)
        {
            Vector3 target = WorldPosition(footprint.CenterX, footprint.CenterY, 0f);
            GameObject wrapper = new GameObject(name);
            wrapper.transform.SetParent(parent, false);
            wrapper.transform.position = target;

            GameObject visual = InstantiateAsset(assetPath, wrapper.transform, name + "_Model", target, Quaternion.Euler(0f, yaw, 0f));
            if (overrideMaterial != null) ApplyMaterial(visual, overrideMaterial);
            Bounds initial = GetBounds(visual);
            float targetWidth = Mathf.Max(footprint.width * WorldScale * footprintFill, 0.25f);
            float targetDepth = Mathf.Max(footprint.height * WorldScale * footprintFill, 0.25f);
            float factor = Mathf.Min(targetWidth / Mathf.Max(initial.size.x, 0.01f),
                targetDepth / Mathf.Max(initial.size.z, 0.01f));
            factor = Mathf.Clamp(factor, 0.08f, 4.5f);
            visual.transform.localScale *= factor;

            Bounds scaled = GetBounds(visual);
            float ground = TerrainHeight(target.x, target.z);
            visual.transform.position += new Vector3(
                target.x - scaled.center.x,
                ground - scaled.min.y,
                target.z - scaled.center.z);
            ConvertRenderers(visual);
            SetStaticRecursively(visual);

            if (addFootprintCollider)
            {
                BoxCollider collider = wrapper.AddComponent<BoxCollider>();
                collider.center = new Vector3(0f, 1.2f, 0f);
                collider.size = new Vector3(
                    Mathf.Max(0.12f, footprint.width * WorldScale),
                    2.4f,
                    Mathf.Max(0.12f, footprint.height * WorldScale));
            }
            GameObjectUtility.SetStaticEditorFlags(
                wrapper,
                StaticEditorFlags.BatchingStatic | StaticEditorFlags.OccluderStatic | StaticEditorFlags.OccludeeStatic);
            return wrapper;
        }

        private static GameObject PlaceNature(
            string name,
            string model,
            Vector2 worldXZ,
            float targetHeight,
            float yaw,
            Transform parent)
        {
            string assetPath = NatureRoot + "/" + model;
            GameObject source = AssetDatabase.LoadAssetAtPath<GameObject>(assetPath);
            if (source == null)
            {
                UnityEngine.Debug.LogWarning("Missing optional nature model: " + assetPath);
                return null;
            }
            float ground = TerrainHeight(worldXZ.x, worldXZ.y);
            Vector3 position = new Vector3(worldXZ.x, ground, worldXZ.y);
            GameObject instance = InstantiateAsset(assetPath, parent, name, position, Quaternion.Euler(0f, yaw, 0f));
            Bounds before = GetBounds(instance);
            float factor = targetHeight / Mathf.Max(before.size.y, 0.01f);
            instance.transform.localScale *= Mathf.Clamp(factor, 0.05f, 8f);
            Bounds after = GetBounds(instance);
            instance.transform.position += Vector3.up * (ground - after.min.y);
            ConvertRenderers(instance);
            SetStaticRecursively(instance);
            return instance;
        }

        private static Renderer CreateRing(string name, Transform parent, float radius, Material material)
        {
            GameObject ring = new GameObject(name, typeof(MeshFilter), typeof(MeshRenderer));
            ring.transform.SetParent(parent, false);
            ring.transform.localPosition = new Vector3(0f, 0.035f, 0f);
            ring.transform.localScale = new Vector3(radius, 1f, radius);
            ring.GetComponent<MeshFilter>().sharedMesh = annulusMesh;
            MeshRenderer renderer = ring.GetComponent<MeshRenderer>();
            renderer.sharedMaterial = material;
            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.receiveShadows = false;
            return renderer;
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
            label.lineSpacing = 0.9f;
            if (bundledChineseFont != null)
            {
                label.font = bundledChineseFont;
                MeshRenderer renderer = label.GetComponent<MeshRenderer>();
                if (renderer != null) renderer.sharedMaterial = bundledChineseFont.material;
            }
            return label;
        }

        private static Material CreateLitMaterial(
            string name,
            Color color,
            Texture texture,
            float smoothness)
        {
            Shader shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null) throw new InvalidOperationException("URP Lit shader is unavailable.");
            var material = new Material(shader) { name = name, enableInstancing = true };
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", color);
            if (material.HasProperty("_Color")) material.SetColor("_Color", color);
            if (texture != null)
            {
                if (material.HasProperty("_BaseMap")) material.SetTexture("_BaseMap", texture);
                if (material.HasProperty("_MainTex")) material.SetTexture("_MainTex", texture);
            }
            if (material.HasProperty("_Metallic")) material.SetFloat("_Metallic", 0f);
            if (material.HasProperty("_Smoothness")) material.SetFloat("_Smoothness", smoothness);
            AssetDatabase.CreateAsset(material, MaterialsRoot + "/" + name + ".mat");
            return material;
        }

        private static Material CreateTransparentMaterial(string name, Color color)
        {
            Material material = CreateLitMaterial(name, color, null, 0f);
            if (material.HasProperty("_Surface")) material.SetFloat("_Surface", 1f);
            if (material.HasProperty("_Blend")) material.SetFloat("_Blend", 0f);
            if (material.HasProperty("_SrcBlend")) material.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
            if (material.HasProperty("_DstBlend")) material.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha);
            if (material.HasProperty("_ZWrite")) material.SetFloat("_ZWrite", 0f);
            material.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
            material.DisableKeyword("_ALPHATEST_ON");
            material.renderQueue = (int)RenderQueue.Transparent;
            return material;
        }

        private static Texture2D CreateTerrainTexture(string name, Color low, Color high, float frequency)
        {
            const int size = 128;
            var texture = new Texture2D(size, size, TextureFormat.RGBA32, true, false)
            {
                name = name,
                wrapMode = TextureWrapMode.Repeat,
                filterMode = FilterMode.Bilinear,
                anisoLevel = 2
            };
            var colors = new Color[size * size];
            for (int y = 0; y < size; y++)
            {
                for (int x = 0; x < size; x++)
                {
                    float a = Mathf.PerlinNoise(x / (float)size * frequency + 3.7f, y / (float)size * frequency + 8.3f);
                    float b = Mathf.PerlinNoise(x / (float)size * frequency * 2.3f + 11.1f,
                        y / (float)size * frequency * 2.3f + 2.4f);
                    colors[y * size + x] = Color.Lerp(low, high, Mathf.Clamp01(a * 0.78f + b * 0.22f));
                }
            }
            texture.SetPixels(colors);
            texture.Apply(true, false);
            AssetDatabase.CreateAsset(texture, TerrainRoot + "/" + name + ".asset");
            return texture;
        }

        private static TerrainLayer CreateTerrainLayer(string name, Texture2D texture, float tileSize)
        {
            var layer = new TerrainLayer
            {
                name = name,
                diffuseTexture = texture,
                tileSize = new Vector2(tileSize, tileSize),
                tileOffset = Vector2.zero,
                metallic = 0f,
                smoothness = 0f
            };
            AssetDatabase.CreateAsset(layer, TerrainRoot + "/" + name + ".terrainlayer");
            return layer;
        }

        private static Mesh CreateAnnulusMesh(int segments, float innerRadius, float outerRadius)
        {
            var vertices = new Vector3[(segments + 1) * 2];
            var uv = new Vector2[vertices.Length];
            var triangles = new int[segments * 6];
            for (int index = 0; index <= segments; index++)
            {
                float angle = index / (float)segments * Mathf.PI * 2f;
                float x = Mathf.Cos(angle);
                float z = Mathf.Sin(angle);
                vertices[index * 2] = new Vector3(x * innerRadius, 0f, z * innerRadius);
                vertices[index * 2 + 1] = new Vector3(x * outerRadius, 0f, z * outerRadius);
                uv[index * 2] = new Vector2(index / (float)segments, 0f);
                uv[index * 2 + 1] = new Vector2(index / (float)segments, 1f);
                if (index == segments) continue;
                int start = index * 6;
                int vertex = index * 2;
                triangles[start] = vertex;
                triangles[start + 1] = vertex + 1;
                triangles[start + 2] = vertex + 2;
                triangles[start + 3] = vertex + 1;
                triangles[start + 4] = vertex + 3;
                triangles[start + 5] = vertex + 2;
            }
            var mesh = new Mesh { name = "MESH_G45_Annulus" };
            mesh.vertices = vertices;
            mesh.uv = uv;
            mesh.triangles = triangles;
            mesh.RecalculateNormals();
            mesh.RecalculateBounds();
            return mesh;
        }

        private static void ApplyMaterial(GameObject root, Material material)
        {
            foreach (Renderer renderer in root.GetComponentsInChildren<Renderer>(true))
            {
                int slots = Mathf.Max(1, renderer.sharedMaterials.Length);
                renderer.sharedMaterials = Enumerable.Repeat(material, slots).ToArray();
                renderer.shadowCastingMode = ShadowCastingMode.On;
                renderer.receiveShadows = true;
            }
        }

        private static void ConvertRenderers(GameObject root)
        {
            foreach (Renderer renderer in root.GetComponentsInChildren<Renderer>(true))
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
            if (source == null) return Materials["Building"];
            if (source.shader != null && source.shader.name.StartsWith("Universal Render Pipeline/", StringComparison.Ordinal))
            {
                return source;
            }
            string sourcePath = AssetDatabase.GetAssetPath(source);
            string key = string.IsNullOrEmpty(sourcePath) ? source.name : sourcePath;
            if (ConvertedMaterials.TryGetValue(key, out Material existing)) return existing;

            Color color = source.HasProperty("_Color") ? source.color : Color.white;
            Texture texture = source.mainTexture;
            string safe = SafeAssetName(source.name);
            if (string.IsNullOrEmpty(safe)) safe = "Source";
            string assetPath = UniqueAssetPath(MaterialsRoot + "/MAT_G45_Converted_" + safe + ".mat");
            Shader shader = Shader.Find("Universal Render Pipeline/Lit");
            var converted = new Material(shader) { name = Path.GetFileNameWithoutExtension(assetPath), enableInstancing = true };
            if (converted.HasProperty("_BaseColor")) converted.SetColor("_BaseColor", color);
            if (converted.HasProperty("_Color")) converted.SetColor("_Color", color);
            if (texture != null)
            {
                if (converted.HasProperty("_BaseMap")) converted.SetTexture("_BaseMap", texture);
                if (converted.HasProperty("_MainTex")) converted.SetTexture("_MainTex", texture);
            }
            if (converted.HasProperty("_Metallic")) converted.SetFloat("_Metallic", 0f);
            if (converted.HasProperty("_Smoothness")) converted.SetFloat("_Smoothness", 0.02f);

            bool cutout = key.IndexOf("leaf", StringComparison.OrdinalIgnoreCase) >= 0 ||
                          key.IndexOf("grass", StringComparison.OrdinalIgnoreCase) >= 0 ||
                          key.IndexOf("flower", StringComparison.OrdinalIgnoreCase) >= 0 ||
                          key.IndexOf("bush", StringComparison.OrdinalIgnoreCase) >= 0;
            if (cutout)
            {
                if (converted.HasProperty("_AlphaClip")) converted.SetFloat("_AlphaClip", 1f);
                if (converted.HasProperty("_Cutoff")) converted.SetFloat("_Cutoff", 0.42f);
                converted.EnableKeyword("_ALPHATEST_ON");
                converted.SetOverrideTag("RenderType", "TransparentCutout");
                converted.renderQueue = (int)RenderQueue.AlphaTest;
            }
            AssetDatabase.CreateAsset(converted, assetPath);
            ConvertedMaterials[key] = converted;
            return converted;
        }

        private static GameObject InstantiateAsset(
            string assetPath,
            Transform parent,
            string name,
            Vector3 position,
            Quaternion rotation)
        {
            GameObject source = LoadGameObject(assetPath);
            GameObject instance = PrefabUtility.InstantiatePrefab(source, parent) as GameObject;
            if (instance == null) instance = UnityEngine.Object.Instantiate(source, parent);
            instance.name = name;
            instance.transform.position = position;
            instance.transform.rotation = rotation;
            return instance;
        }

        private static GameObject LoadGameObject(string path)
        {
            GameObject asset = AssetDatabase.LoadAssetAtPath<GameObject>(path);
            if (asset == null) throw new FileNotFoundException("Missing GameObject asset", path);
            return asset;
        }

        private static void ScaleAndPlaceToHeight(GameObject item, float targetHeight, float groundY)
        {
            Bounds before = GetBounds(item);
            item.transform.localScale *= targetHeight / Mathf.Max(before.size.y, 0.01f);
            Bounds after = GetBounds(item);
            item.transform.position += Vector3.up * (groundY - after.min.y);
            SetStaticRecursively(item);
        }

        private static Bounds GetBounds(GameObject root)
        {
            Renderer[] renderers = root.GetComponentsInChildren<Renderer>(true);
            if (renderers.Length == 0) return new Bounds(root.transform.position, Vector3.one * 0.01f);
            Bounds bounds = renderers[0].bounds;
            for (int index = 1; index < renderers.Length; index++) bounds.Encapsulate(renderers[index].bounds);
            return bounds;
        }

        private static void SetStaticRecursively(GameObject root)
        {
            foreach (Transform transform in root.GetComponentsInChildren<Transform>(true))
            {
                GameObjectUtility.SetStaticEditorFlags(
                    transform.gameObject,
                    StaticEditorFlags.BatchingStatic | StaticEditorFlags.OccludeeStatic);
            }
        }

        private static Vector3 WorldPosition(float gameX, float gameY, float heightOffset)
        {
            float worldX = (gameX - GameplayOriginX) * WorldScale;
            float worldZ = (GameplayOriginY - gameY) * WorldScale;
            return new Vector3(worldX, TerrainHeight(worldX, worldZ) + heightOffset, worldZ);
        }

        private static Vector2 GameToWorld2(float gameX, float gameY)
        {
            return new Vector2(
                (gameX - GameplayOriginX) * WorldScale,
                (GameplayOriginY - gameY) * WorldScale);
        }

        private static Vector2[] WorldPolyline(params (float x, float y)[] points)
        {
            return points.Select(point => GameToWorld2(point.x, point.y)).ToArray();
        }

        private static float DistanceToPolyline(Vector2 point, IReadOnlyList<Vector2> polyline)
        {
            float best = float.PositiveInfinity;
            for (int index = 0; index < polyline.Count - 1; index++)
            {
                best = Mathf.Min(best, DistanceToSegment(point, polyline[index], polyline[index + 1]));
            }
            return best;
        }

        private static float DistanceToSegment(Vector2 point, Vector2 start, Vector2 end)
        {
            Vector2 segment = end - start;
            float denominator = segment.sqrMagnitude;
            if (denominator < 0.00001f) return Vector2.Distance(point, start);
            float t = Mathf.Clamp01(Vector2.Dot(point - start, segment) / denominator);
            return Vector2.Distance(point, start + segment * t);
        }

        private static float TerrainHeight(float worldX, float worldZ)
        {
            return productionTerrain == null
                ? 0f
                : productionTerrain.SampleHeight(new Vector3(worldX, 0f, worldZ)) + productionTerrain.transform.position.y;
        }

        private static string BundleGameplayBridge(string outputDirectory)
        {
            string workspaceRoot = Path.GetFullPath(Path.Combine(Application.dataPath, "..", ".."));
            string source = Path.Combine(workspaceRoot, "dist-g45-bridge", "g45-gameplay-host.mjs");
            if (!File.Exists(source))
            {
                UnityEngine.Debug.LogWarning("G45 gameplay bridge bundle was not available during player build: " + source);
                return string.Empty;
            }
            string targetDirectory = Path.Combine(outputDirectory, "GameplayBridge");
            Directory.CreateDirectory(targetDirectory);
            string target = Path.Combine(targetDirectory, "g45-gameplay-host.mjs");
            File.Copy(source, target, true);
            return target;
        }

        private static void WriteWindowsLauncher(string outputDirectory)
        {
            string path = Path.Combine(outputDirectory, "Start_StrategyDefense_G45.cmd");
            File.WriteAllText(path,
                "@echo off\r\n" +
                "cd /d \"%~dp0\"\r\n" +
                "start \"Strategy Defense\" \"StrategyDefenseG45.exe\" -screen-width 1280 -screen-height 720 -screen-fullscreen 0\r\n");
        }

        private static string GetEvidenceDirectory()
        {
            return Path.GetFullPath(Path.Combine(
                Application.dataPath,
                "..",
                "..",
                "docs",
                "reports",
                "evidence",
                "v1-g45-frontier-village-3d"));
        }

        private static string UniqueAssetPath(string path)
        {
            string result = path;
            int suffix = 1;
            while (AssetDatabase.LoadMainAssetAtPath(result) != null)
            {
                result = Path.ChangeExtension(path, null) + "_" + suffix++ + Path.GetExtension(path);
            }
            return result.Replace('\\', '/');
        }

        private static void EnsureAssetFolder(string path)
        {
            if (AssetDatabase.IsValidFolder(path)) return;
            string parent = Path.GetDirectoryName(path)?.Replace('\\', '/');
            if (string.IsNullOrEmpty(parent)) return;
            EnsureAssetFolder(parent);
            AssetDatabase.CreateFolder(parent, Path.GetFileName(path));
        }

        private static string SafeAssetName(string value)
        {
            if (string.IsNullOrEmpty(value)) return "Unnamed";
            foreach (char invalid in Path.GetInvalidFileNameChars()) value = value.Replace(invalid, '_');
            return value.Replace(' ', '_').Replace('/', '_').Replace('\\', '_');
        }
    }
}
