using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace StrategyDefense.Breakthrough.Editor
{
    /// <summary>
    /// Read-only inventory of already-authorized TARBO structure prefabs considered
    /// for CORE_01. It creates temporary instances only to measure renderer bounds;
    /// no source prefab or production scene is saved.
    /// </summary>
    public static class BreakthroughCoreVisualAssetAudit
    {
        public const string SelectedCorePrefab =
            "Assets/TARBO-TowerDefensePack/Prefabs/Towers/TB_Barracks_Lvl3.prefab";
        public const string SelectedCoreUrpMaterial =
            "Assets/StrategyDefense/NO328/Generated/Materials/MAT_NO328_Converted_Towers_Violet.mat";

        private static readonly string[] Candidates =
        {
            "Assets/TARBO-TowerDefensePack/Prefabs/Towers/TB_Barracks_Lvl3.prefab",
            "Assets/TARBO-TowerDefensePack/Prefabs/Towers/TB_Barracks_Lvl4A.prefab",
            "Assets/TARBO-TowerDefensePack/Prefabs/Towers/TB_Barracks_Lvl4B.prefab",
            "Assets/TARBO-TowerDefensePack/Prefabs/Structures/TB_Str_Tower.prefab"
        };

        [Serializable]
        private sealed class AuditDocument
        {
            public string task = "V1_NO328_CORE_VISIBLE_AND_STATION_LIVENESS_FIX";
            public string generatedAtUtc;
            public string selectedCorePrefab;
            public string selectionReason;
            public PrefabRecord[] candidates;
        }

        [Serializable]
        private sealed class PrefabRecord
        {
            public string assetPath;
            public string assetGuid;
            public string rootName;
            public int transformCount;
            public int rendererCount;
            public int meshRendererCount;
            public int skinnedRendererCount;
            public int colliderCount;
            public string[] rendererPaths;
            public Vector3 boundsCenter;
            public Vector3 boundsSize;
            public bool selected;
            public string classification;
        }

        [Serializable]
        private sealed class GeneratedSceneVisualVerification
        {
            public string task = "V1_NO328_CORE_VISIBLE_AND_STATION_LIVENESS_FIX";
            public string generatedAtUtc;
            public string scenePath;
            public int structurePresenterCount;
            public int corePresenterCount;
            public int towerPresenterCount;
            public string coreSourceAssetPath;
            public string coreVisualHierarchyPath;
            public int coreVisualRendererCount;
            public int coreVisualEnabledRendererCount;
            public int coreVisualActiveRendererCount;
            public bool coreVisualRootActiveInHierarchy;
            public string[] coreVisualMaterialPaths;
            public string[] coreVisualShaders;
            public bool coreUsesExpectedUrpMaterial;
            public bool coreShadersSupported;
            public Vector3 coreVisualBoundsCenter;
            public Vector3 coreVisualBoundsSize;
            public string legacyPlatformHierarchyPath;
            public int legacyPlatformRendererCount;
            public bool legacyPlatformRenderersDisabled;
            public bool coreHasHealthPresentation;
            public bool coreHasDestroyedStatusPresentation;
            public bool towerControlsSourceVisual;
            public bool towerHasDestroyedStatusPresentation;
            public string result;
        }

        public static void AuditBatch()
        {
            try
            {
                RunAudit();
                EditorApplication.Exit(0);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                EditorApplication.Exit(2);
            }
        }

        [MenuItem("Strategy Defense/Breakthrough/Audit CORE Visual Assets")]
        public static void RunAudit()
        {
            EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            var records = new List<PrefabRecord>();
            foreach (string path in Candidates)
            {
                GameObject prefab = AssetDatabase.LoadAssetAtPath<GameObject>(path);
                if (prefab == null) throw new FileNotFoundException("CORE candidate missing: " + path);
                GameObject instance = (GameObject)PrefabUtility.InstantiatePrefab(prefab);
                instance.transform.SetPositionAndRotation(Vector3.zero, Quaternion.identity);
                instance.transform.localScale = Vector3.one;
                Renderer[] renderers = instance.GetComponentsInChildren<Renderer>(true);
                Bounds bounds = CombinedBounds(renderers);
                records.Add(new PrefabRecord
                {
                    assetPath = path,
                    assetGuid = AssetDatabase.AssetPathToGUID(path),
                    rootName = prefab.name,
                    transformCount = instance.GetComponentsInChildren<Transform>(true).Length,
                    rendererCount = renderers.Length,
                    meshRendererCount = renderers.Count(value => value is MeshRenderer),
                    skinnedRendererCount = renderers.Count(value => value is SkinnedMeshRenderer),
                    colliderCount = instance.GetComponentsInChildren<Collider>(true).Length,
                    rendererPaths = renderers.Select(value => RelativePath(instance.transform, value.transform)).ToArray(),
                    boundsCenter = bounds.center,
                    boundsSize = bounds.size,
                    selected = string.Equals(path, SelectedCorePrefab, StringComparison.Ordinal),
                    classification = path.Contains("Barracks")
                        ? "FULL_BUILDING_WITH_DISTINCT_SILHOUETTE"
                        : "STRUCTURAL_TOWER_NOT_SELECTED_AS_COMMAND_BUILDING"
                });
                UnityEngine.Object.DestroyImmediate(instance);
            }

            string directory = Path.GetFullPath(Path.Combine(Application.dataPath,
                "../Evidence/CoreVisibleStationLivenessFix"));
            Directory.CreateDirectory(directory);
            string output = Path.Combine(directory, "CORE_VISUAL_ASSET_AUDIT.json");
            var document = new AuditDocument
            {
                generatedAtUtc = DateTime.UtcNow.ToString("O"),
                selectedCorePrefab = SelectedCorePrefab,
                selectionReason = "Authorized TARBO full barracks building with roof, body and two door renderers. Its native 8.440 x 8.456 world footprint is the closest full-building fit to the existing 8 x 8 CORE_01 logic footprint; selected over the flat TB_BuildingPoint platform, the larger L4 barracks and the generic standalone structural tower.",
                candidates = records.ToArray()
            };
            File.WriteAllText(output, JsonUtility.ToJson(document, true), new UTF8Encoding(false));
            Debug.Log("[BREAKTHROUGH_CORE_VISUAL_ASSET_AUDIT_PASS] " + output);
        }

        public static void VerifyGeneratedSceneBatch()
        {
            try
            {
                VerifyGeneratedScene();
                EditorApplication.Exit(0);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                EditorApplication.Exit(2);
            }
        }

        [MenuItem("Strategy Defense/Breakthrough/Verify Generated Structure Visuals")]
        public static void VerifyGeneratedScene()
        {
            string scenePath = BreakthroughPrototypeSceneBuilder.OutputScene;
            if (AssetDatabase.LoadAssetAtPath<SceneAsset>(scenePath) == null)
                throw new FileNotFoundException("Generated breakthrough scene missing: " + scenePath);
            Scene scene = EditorSceneManager.OpenScene(scenePath, OpenSceneMode.Single);
            BreakthroughStructurePresenter[] presenters = Resources
                .FindObjectsOfTypeAll<BreakthroughStructurePresenter>()
                .Where(value => value != null && value.gameObject.scene == scene)
                .ToArray();
            BreakthroughStructurePresenter[] cores = presenters
                .Where(value => string.Equals(value.structureId, "CORE_01", StringComparison.Ordinal))
                .ToArray();
            BreakthroughStructurePresenter[] towers = presenters
                .Where(value => string.Equals(value.structureId, "TOWER_01", StringComparison.Ordinal))
                .ToArray();
            if (cores.Length != 1 || towers.Length != 1)
                throw new InvalidDataException("Generated scene must contain exactly one CORE_01 and one TOWER_01 presenter.");

            BreakthroughStructurePresenter core = cores[0];
            BreakthroughStructurePresenter tower = towers[0];
            if (!string.Equals(core.sourceAssetPath, SelectedCorePrefab, StringComparison.Ordinal)
                || core.sourceVisual == null)
                throw new InvalidDataException("CORE_01 does not consume the selected full-building prefab.");
            Renderer[] coreRenderers = core.sourceVisual.GetComponentsInChildren<Renderer>(true);
            if (coreRenderers.Length != 3 || coreRenderers.Any(value => !value.enabled))
                throw new InvalidDataException("CORE_01 full-building renderer set is incomplete or disabled.");
            Material[] coreMaterials = coreRenderers
                .SelectMany(value => value.sharedMaterials ?? Array.Empty<Material>())
                .Where(value => value != null)
                .ToArray();
            string[] coreMaterialPaths = coreMaterials
                .Select(AssetDatabase.GetAssetPath)
                .Distinct(StringComparer.Ordinal)
                .ToArray();
            string[] coreShaders = coreMaterials
                .Select(value => value.shader != null ? value.shader.name : string.Empty)
                .Distinct(StringComparer.Ordinal)
                .ToArray();
            bool expectedUrpMaterial = coreMaterialPaths.Length == 1
                && string.Equals(coreMaterialPaths[0], SelectedCoreUrpMaterial, StringComparison.Ordinal);
            bool supportedShaders = coreMaterials.Length > 0
                && coreMaterials.All(value => value.shader != null && value.shader.isSupported);
            bool activeHierarchy = core.sourceVisual.gameObject.activeInHierarchy
                && coreRenderers.All(value => value.gameObject.activeInHierarchy);
            if (!expectedUrpMaterial || !supportedShaders || !activeHierarchy)
                throw new InvalidDataException(
                    "CORE_01 full-building render path is not standalone-URP ready. material="
                    + string.Join(",", coreMaterialPaths) + " shaders=" + string.Join(",", coreShaders)
                    + " active=" + activeHierarchy);
            Bounds coreBounds = CombinedBounds(coreRenderers);

            const string legacyPath =
                "MAP01_FRONTIER_VILLAGE_NO328_PRODUCTION/NO328 Rush River Environment - Preserved Source Copy/Towers/TB_BuildingPoint (7)";
            Transform legacyPlatform = FindTransform(scene, legacyPath);
            if (legacyPlatform == null)
                throw new InvalidDataException("Legacy CORE placement platform no longer resolves in the scene copy.");
            Renderer[] legacyRenderers = legacyPlatform.GetComponentsInChildren<Renderer>(true);
            bool legacyHidden = legacyRenderers.Length > 0 && legacyRenderers.All(value => !value.enabled);
            if (!legacyHidden)
                throw new InvalidDataException("Legacy CORE placement platform is still visible beside the real building.");

            bool towerControlsSource = tower.sourceVisual != null
                && tower.sourceVisual.GetComponentsInChildren<Renderer>(true).Length > 0;
            var record = new GeneratedSceneVisualVerification
            {
                generatedAtUtc = DateTime.UtcNow.ToString("O"),
                scenePath = scenePath,
                structurePresenterCount = presenters.Length,
                corePresenterCount = cores.Length,
                towerPresenterCount = towers.Length,
                coreSourceAssetPath = core.sourceAssetPath,
                coreVisualHierarchyPath = HierarchyPath(core.sourceVisual),
                coreVisualRendererCount = coreRenderers.Length,
                coreVisualEnabledRendererCount = coreRenderers.Count(value => value.enabled),
                coreVisualActiveRendererCount = coreRenderers.Count(value => value.gameObject.activeInHierarchy),
                coreVisualRootActiveInHierarchy = core.sourceVisual.gameObject.activeInHierarchy,
                coreVisualMaterialPaths = coreMaterialPaths,
                coreVisualShaders = coreShaders,
                coreUsesExpectedUrpMaterial = expectedUrpMaterial,
                coreShadersSupported = supportedShaders,
                coreVisualBoundsCenter = coreBounds.center,
                coreVisualBoundsSize = coreBounds.size,
                legacyPlatformHierarchyPath = legacyPath,
                legacyPlatformRendererCount = legacyRenderers.Length,
                legacyPlatformRenderersDisabled = legacyHidden,
                coreHasHealthPresentation = core.healthFill != null && core.worldLabel != null,
                coreHasDestroyedStatusPresentation = core.destroyedStatusLabel != null,
                towerControlsSourceVisual = towerControlsSource,
                towerHasDestroyedStatusPresentation = tower.destroyedStatusLabel != null,
                result = "PASS"
            };
            if (!record.coreHasHealthPresentation || !record.coreHasDestroyedStatusPresentation
                || !record.towerControlsSourceVisual || !record.towerHasDestroyedStatusPresentation)
                throw new InvalidDataException("Generated structure presentation references are incomplete.");

            string directory = Path.GetFullPath(Path.Combine(Application.dataPath,
                "../Evidence/CoreVisibleStationLivenessFix"));
            Directory.CreateDirectory(directory);
            string output = Path.Combine(directory, "GENERATED_CORE_VISIBILITY_VERIFICATION.json");
            File.WriteAllText(output, JsonUtility.ToJson(record, true), new UTF8Encoding(false));
            Debug.Log("[BREAKTHROUGH_GENERATED_STRUCTURE_VISUAL_VERIFY_PASS] " + output);
        }

        private static Bounds CombinedBounds(Renderer[] renderers)
        {
            if (renderers == null || renderers.Length == 0)
                throw new InvalidDataException("CORE candidate has no renderers.");
            Bounds bounds = renderers[0].bounds;
            for (int index = 1; index < renderers.Length; index++) bounds.Encapsulate(renderers[index].bounds);
            return bounds;
        }

        private static string RelativePath(Transform root, Transform value)
        {
            if (root == value) return root.name;
            var segments = new List<string>();
            Transform cursor = value;
            while (cursor != null && cursor != root)
            {
                segments.Add(cursor.name);
                cursor = cursor.parent;
            }
            segments.Add(root.name);
            segments.Reverse();
            return string.Join("/", segments);
        }

        private static string HierarchyPath(Transform value)
        {
            var segments = new List<string>();
            Transform cursor = value;
            while (cursor != null)
            {
                segments.Add(cursor.name);
                cursor = cursor.parent;
            }
            segments.Reverse();
            return string.Join("/", segments);
        }

        private static Transform FindTransform(Scene scene, string path)
        {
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
    }
}
