using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using StrategyDefense.ToonyPeopleProduction;
using Unity.Profiling;
using UnityEngine;
using UnityEngine.Profiling;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace StrategyDefense.ToonyTinyBuildingAudit
{
    public enum BuildingAuditCaptureMode
    {
        MainGate = 0,
        Overview = 1,
        CGate = 2
    }

    [Serializable]
    public sealed class BuildingAuditShot
    {
        public string fileName;
        public Vector3 cameraPosition;
        public Vector3 cameraTarget;
        public float orthographicSize = 10f;
        public int width = 1600;
        public int height = 900;
    }

    /// <summary>
    /// Evidence-only runtime harness for the Toony Tiny building audit. It captures
    /// dedicated presentation scenes and samples a small set of runtime counters.
    /// It does not contain gameplay or modify source package assets.
    /// </summary>
    public sealed class BuildingAuditEvidenceCapture : MonoBehaviour
    {
        [Serializable]
        private sealed class CaptureSummary
        {
            public string capturedAt;
            public string engineVersion;
            public string platform;
            public string graphicsDevice;
            public string graphicsApi;
            public string scene;
            public string mode;
            public string outputDirectory;
            public List<string> screenshots = new List<string>();
            public List<string> evidenceFiles = new List<string>();
            public string status;
        }

        [Serializable]
        private sealed class PerformanceSample
        {
            public string capturedAt;
            public string engineVersion;
            public string platform;
            public string graphicsDevice;
            public string graphicsApi;
            public string renderPipeline;
            public string scene;
            public int unitCount;
            public int siegeCount;
            public int buildingCount;
            public int warmupFrames;
            public int sampleFrames;
            public float sampleSeconds;
            public float fps;
            public float averageFrameMS;
            public float p95FrameMS;
            public float p99FrameMS;
            public float allocatedMemoryMB;
            public float reservedMemoryMB;
            public int rendererCount;
            public int materialCount;
            public int textureCount;
            public float referencedTextureMemoryMB;
            public long uniqueMeshTriangles;
            public float batches;
            public float setPassCalls;
            public float gpuTriangles;
            public float gpuVertices;
            public string unavailableValue;
            public string notes;
        }

        private sealed class RecorderSet : IDisposable
        {
            public ProfilerRecorder batches;
            public ProfilerRecorder setPass;
            public ProfilerRecorder triangles;
            public ProfilerRecorder vertices;

            public RecorderSet()
            {
                batches = Start(ProfilerCategory.Render, "Batches Count");
                setPass = Start(ProfilerCategory.Render, "SetPass Calls Count");
                triangles = Start(ProfilerCategory.Render, "Triangles Count");
                vertices = Start(ProfilerCategory.Render, "Vertices Count");
            }

            public void Dispose()
            {
                Dispose(ref batches);
                Dispose(ref setPass);
                Dispose(ref triangles);
                Dispose(ref vertices);
            }

            private static ProfilerRecorder Start(ProfilerCategory category, string name)
            {
                try
                {
                    return ProfilerRecorder.StartNew(category, name);
                }
                catch (Exception exception)
                {
                    Debug.LogWarning("[BUILDING_AUDIT] Profiler counter unavailable: " + name + ". " + exception.Message);
                    return default;
                }
            }

            private static void Dispose(ref ProfilerRecorder recorder)
            {
                if (recorder.Valid) recorder.Dispose();
                recorder = default;
            }
        }

        [Header("Scene contract")]
        public BuildingAuditCaptureMode captureMode;
        public Camera captureCamera;
        public string outputDirectory;
        public BuildingAuditShot[] shots = Array.Empty<BuildingAuditShot>();
        public UnitPresentation[] units = Array.Empty<UnitPresentation>();
        public GameObject[] siegeObjects = Array.Empty<GameObject>();
        public GameObject[] buildingObjects = Array.Empty<GameObject>();
        public bool runOnStart = true;
        public bool quitWhenComplete;

        [Header("Quick performance sample")]
        public int warmupFrames = 120;
        public int sampleFrames = 240;

        private static bool sceneRouteAttempted;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void RouteCommandLineScene()
        {
            if (sceneRouteAttempted) return;
            sceneRouteAttempted = true;
            string requested = ReadStringArgument("-buildingAuditScene", string.Empty);
            if (string.IsNullOrWhiteSpace(requested)) return;
            Scene current = SceneManager.GetActiveScene();
            if (string.Equals(current.name, requested, StringComparison.OrdinalIgnoreCase)) return;
            if (!Application.CanStreamedLevelBeLoaded(requested))
            {
                Debug.LogError("[BUILDING_AUDIT] Requested scene is missing from Build Settings: " + requested);
                return;
            }
            SceneManager.LoadScene(requested, LoadSceneMode.Single);
        }

        private IEnumerator Start()
        {
            if (!runOnStart) yield break;
            if (captureCamera == null) captureCamera = Camera.main;
            if (captureCamera == null)
            {
                Debug.LogError("[BUILDING_AUDIT] No capture camera.");
                yield break;
            }

            Application.targetFrameRate = 60;
            QualitySettings.vSyncCount = 0;
            GraphicsSettings.useScriptableRenderPipelineBatching = true;
            outputDirectory = ResolveOutputDirectory(outputDirectory);
            Directory.CreateDirectory(outputDirectory);

            PrepareUnits();
            var summary = new CaptureSummary
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                platform = Application.platform.ToString(),
                graphicsDevice = SystemInfo.graphicsDeviceName,
                graphicsApi = SystemInfo.graphicsDeviceType.ToString(),
                scene = SceneManager.GetActiveScene().name,
                mode = captureMode.ToString(),
                outputDirectory = outputDirectory,
                status = "RUNNING"
            };

            yield return null;
            yield return new WaitForSecondsRealtime(0.8f);
            foreach (BuildingAuditShot shot in shots ?? Array.Empty<BuildingAuditShot>())
            {
                if (shot == null || string.IsNullOrWhiteSpace(shot.fileName)) continue;
                yield return CaptureShot(shot, summary);
            }

            if (captureMode == BuildingAuditCaptureMode.CGate)
            {
                string performanceFile = "TOONY_TINY_BUILDING_PERFORMANCE.json";
                yield return SamplePerformance(Path.Combine(outputDirectory, performanceFile));
                summary.evidenceFiles.Add(performanceFile);
            }

            summary.status = "COMPLETE";
            string summaryName = "TOONY_TINY_BUILDING_CAPTURE_" + SafeFileName(SceneManager.GetActiveScene().name) + ".json";
            File.WriteAllText(Path.Combine(outputDirectory, summaryName), JsonUtility.ToJson(summary, true));
            Debug.Log("[BUILDING_AUDIT_COMPLETE] " + summaryName);

            if (quitWhenComplete || HasArgument("-buildingAuditQuit"))
            {
                yield return null;
                Application.Quit(0);
            }
        }

        private void PrepareUnits()
        {
            UnitPresentation[] active = (units ?? Array.Empty<UnitPresentation>())
                .Where(unit => unit != null)
                .ToArray();
            UnitAnimationState[] pattern =
            {
                UnitAnimationState.Idle,
                UnitAnimationState.Walk,
                UnitAnimationState.Idle,
                UnitAnimationState.Attack
            };
            for (int index = 0; index < active.Length; index++)
            {
                active[index].SetAutomaticDistanceUpdates(false);
                active[index].PlayState(pattern[index % pattern.Length], (index % 5) * 0.12f);
            }
        }

        private IEnumerator CaptureShot(BuildingAuditShot shot, CaptureSummary summary)
        {
            captureCamera.enabled = true;
            captureCamera.targetTexture = null;
            captureCamera.transform.SetPositionAndRotation(
                shot.cameraPosition,
                Quaternion.LookRotation(
                    (shot.cameraTarget - shot.cameraPosition).normalized,
                    Vector3.up));
            captureCamera.orthographic = true;
            captureCamera.orthographicSize = shot.orthographicSize;
            captureCamera.ResetWorldToCameraMatrix();
            captureCamera.ResetProjectionMatrix();
            Screen.SetResolution(shot.width, shot.height, false);
            for (int frame = 0; frame < 8 &&
                 (Screen.width != shot.width || Screen.height != shot.height); frame++)
            {
                yield return null;
            }
            captureCamera.ResetAspect();
            captureCamera.ResetProjectionMatrix();
            yield return null;
            yield return null;
            yield return new WaitForEndOfFrame();

            string path = Path.Combine(outputDirectory, shot.fileName);
            if (File.Exists(path)) File.Delete(path);

            // Capture the actual player framebuffer. Camera.Render() under the
            // Tuanjie URP player can reuse stale SRP culling/projection state after
            // a runtime camera move, which produced invalid evidence images. The
            // normal frame path gives every shot an independently evaluated camera.
            ScreenCapture.CaptureScreenshot(path, 1);
            for (int frame = 0; frame < 120; frame++)
            {
                yield return null;
                if (File.Exists(path) && new FileInfo(path).Length > 0) break;
            }

            if (!File.Exists(path) || new FileInfo(path).Length == 0)
            {
                throw new IOException("Screenshot capture failed: " + path);
            }
            summary.screenshots.Add(shot.fileName);
            Debug.Log("[BUILDING_AUDIT_SCREENSHOT] " + path);
        }

        private IEnumerator SamplePerformance(string path)
        {
            for (int index = 0; index < warmupFrames; index++) yield return null;

            var frameTimes = new List<float>(sampleFrames);
            var batches = new List<long>(sampleFrames);
            var setPass = new List<long>(sampleFrames);
            var triangles = new List<long>(sampleFrames);
            var vertices = new List<long>(sampleFrames);
            float seconds = 0f;

            using (var recorders = new RecorderSet())
            {
                for (int index = 0; index < sampleFrames; index++)
                {
                    yield return null;
                    float delta = Mathf.Max(Time.unscaledDeltaTime, 0.000001f);
                    seconds += delta;
                    frameTimes.Add(delta * 1000f);
                    AddPositive(recorders.batches, batches);
                    AddPositive(recorders.setPass, setPass);
                    AddPositive(recorders.triangles, triangles);
                    AddPositive(recorders.vertices, vertices);
                }
            }

            Renderer[] renderers = FindObjectsOfType<Renderer>(false);
            Material[] materials = renderers
                .SelectMany(renderer => renderer.sharedMaterials ?? Array.Empty<Material>())
                .Where(material => material != null)
                .Distinct()
                .ToArray();
            Texture[] textures = materials
                .SelectMany(GetTextures)
                .Where(texture => texture != null)
                .Distinct()
                .ToArray();

            var meshes = new HashSet<Mesh>();
            foreach (Renderer renderer in renderers)
            {
                if (renderer is SkinnedMeshRenderer skinned && skinned.sharedMesh != null) meshes.Add(skinned.sharedMesh);
                MeshFilter filter = renderer.GetComponent<MeshFilter>();
                if (filter != null && filter.sharedMesh != null) meshes.Add(filter.sharedMesh);
            }

            long triangleCount = 0;
            foreach (Mesh mesh in meshes)
            {
                for (int subMesh = 0; subMesh < mesh.subMeshCount; subMesh++)
                {
                    triangleCount += (long)mesh.GetIndexCount(subMesh) / 3L;
                }
            }

            frameTimes.Sort();
            var sample = new PerformanceSample
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                platform = Application.platform.ToString(),
                graphicsDevice = SystemInfo.graphicsDeviceName,
                graphicsApi = SystemInfo.graphicsDeviceType.ToString(),
                renderPipeline = GraphicsSettings.currentRenderPipeline != null
                    ? GraphicsSettings.currentRenderPipeline.name
                    : "NONE",
                scene = SceneManager.GetActiveScene().name,
                unitCount = (units ?? Array.Empty<UnitPresentation>()).Count(unit => unit != null),
                siegeCount = (siegeObjects ?? Array.Empty<GameObject>()).Count(item => item != null),
                buildingCount = (buildingObjects ?? Array.Empty<GameObject>()).Count(item => item != null),
                warmupFrames = warmupFrames,
                sampleFrames = sampleFrames,
                sampleSeconds = seconds,
                fps = seconds > 0f ? sampleFrames / seconds : -1f,
                averageFrameMS = frameTimes.Count > 0 ? frameTimes.Average() : -1f,
                p95FrameMS = Percentile(frameTimes, 0.95f),
                p99FrameMS = Percentile(frameTimes, 0.99f),
                allocatedMemoryMB = Profiler.GetTotalAllocatedMemoryLong() / (1024f * 1024f),
                reservedMemoryMB = Profiler.GetTotalReservedMemoryLong() / (1024f * 1024f),
                rendererCount = renderers.Length,
                materialCount = materials.Length,
                textureCount = textures.Length,
                referencedTextureMemoryMB = textures.Sum(texture => Profiler.GetRuntimeMemorySizeLong(texture)) / (1024f * 1024f),
                uniqueMeshTriangles = triangleCount,
                batches = MeanOrUnavailable(batches),
                setPassCalls = MeanOrUnavailable(setPass),
                gpuTriangles = MeanOrUnavailable(triangles),
                gpuVertices = MeanOrUnavailable(vertices),
                unavailableValue = "NOT_AVAILABLE",
                notes = "Quick WindowsPlayer structural sample for buildings + 20 frozen V1 units + siege. This is not a mobile or WeChat benchmark. Negative counter values mean NOT_AVAILABLE."
            };
            File.WriteAllText(path, JsonUtility.ToJson(sample, true));
            Debug.Log("[BUILDING_AUDIT_PERFORMANCE] " + path);
        }

        private static IEnumerable<Texture> GetTextures(Material material)
        {
            if (material == null || material.shader == null) yield break;
            foreach (string property in material.GetTexturePropertyNames())
            {
                Texture texture = material.GetTexture(property);
                if (texture != null) yield return texture;
            }
        }

        private static void AddPositive(ProfilerRecorder recorder, ICollection<long> destination)
        {
            if (!recorder.Valid || recorder.Count <= 0) return;
            long value = recorder.LastValue;
            if (value > 0) destination.Add(value);
        }

        private static float MeanOrUnavailable(ICollection<long> values)
        {
            return values == null || values.Count == 0 ? -1f : (float)values.Average(value => (double)value);
        }

        private static float Percentile(IReadOnlyList<float> sorted, float percentile)
        {
            if (sorted == null || sorted.Count == 0) return -1f;
            int index = Mathf.Clamp(Mathf.CeilToInt(percentile * sorted.Count) - 1, 0, sorted.Count - 1);
            return sorted[index];
        }

        private static string ResolveOutputDirectory(string requested)
        {
            if (!string.IsNullOrWhiteSpace(requested)) return Path.GetFullPath(requested);
            return Path.GetFullPath(Path.Combine(Application.persistentDataPath, "ToonyTinyBuildingAudit"));
        }

        private static string ReadStringArgument(string name, string fallback)
        {
            string[] arguments = Environment.GetCommandLineArgs();
            for (int index = 0; index < arguments.Length - 1; index++)
            {
                if (string.Equals(arguments[index], name, StringComparison.OrdinalIgnoreCase)) return arguments[index + 1];
            }
            return fallback;
        }

        private static bool HasArgument(string name)
        {
            return Environment.GetCommandLineArgs().Any(argument =>
                string.Equals(argument, name, StringComparison.OrdinalIgnoreCase));
        }

        private static string SafeFileName(string value)
        {
            foreach (char invalid in Path.GetInvalidFileNameChars()) value = value.Replace(invalid, '_');
            return value;
        }
    }
}
