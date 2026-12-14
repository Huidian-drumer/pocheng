using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace StrategyDefense.NO328.Editor
{
    /// <summary>
    /// Non-destructive authenticity audit for the two original NO328 demo scenes.
    /// The source scenes are opened, inspected and rendered in memory only. This
    /// tool never saves either source scene and never invokes the G45 builders.
    /// </summary>
    public static class NO328SceneAudit
    {
        private const int CaptureWidth = 1280;
        private const int CaptureHeight = 720;
        private const float CameraPitch = 52f;
        private const float CameraYaw = 135f;
        private const string ToolVersion = "1.0.0";

        private static readonly SceneSpec[] Scenes =
        {
            new SceneSpec(
                "Tarbo_Rush_River",
                "Assets/TARBO-TowerDefensePack/Demo/Tarbo Rush_River.unity"),
            new SceneSpec(
                "Tarbo_of_Legend",
                "Assets/TARBO-TowerDefensePack/Demo/Tarbo of Legend.unity")
        };

        [MenuItem("Strategy Defense/NO328/Run Scene Authenticity Audit")]
        public static void RunFromMenu()
        {
            RunInternal(false);
        }

        // CLI entry point:
        // -executeMethod StrategyDefense.NO328.Editor.NO328SceneAudit.RunBatch
        public static void RunBatch()
        {
            RunInternal(true);
        }

        private static void RunInternal(bool exitWhenFinished)
        {
            string outputDirectory = Path.GetFullPath(Path.Combine(
                Application.dataPath,
                "..",
                "Evidence",
                "NO328SceneAudit"));
            Directory.CreateDirectory(outputDirectory);

            var summary = new AuditSummary
            {
                toolVersion = ToolVersion,
                generatedAtUtc = DateTime.UtcNow.ToString("o"),
                resolution = CaptureWidth + "x" + CaptureHeight,
                cameraProjection = "Orthographic",
                cameraPitchDegrees = CameraPitch,
                cameraYawDegrees = CameraYaw,
                sourceScenesSaved = false,
                entries = new AuditSummaryEntry[Scenes.Length]
            };

            bool failed = false;
            for (int index = 0; index < Scenes.Length; index++)
            {
                SceneSpec spec = Scenes[index];
                try
                {
                    summary.entries[index] = AuditScene(spec, outputDirectory);
                }
                catch (Exception exception)
                {
                    failed = true;
                    string errorPath = Path.Combine(outputDirectory, spec.fileStem + ".error.txt");
                    File.WriteAllText(errorPath, exception.ToString(), new UTF8Encoding(false));
                    summary.entries[index] = new AuditSummaryEntry
                    {
                        label = spec.fileStem,
                        sourceScenePath = spec.assetPath,
                        status = "FAIL",
                        error = exception.Message
                    };
                    Debug.LogException(exception);
                }
            }

            string summaryPath = Path.Combine(outputDirectory, "NO328_SCENE_AUDIT_SUMMARY.json");
            File.WriteAllText(
                summaryPath,
                JsonUtility.ToJson(summary, true),
                new UTF8Encoding(false));

            // Leave no audited source scene loaded or dirty after the batch.
            EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            Debug.Log("[NO328SceneAudit] Completed. Output: " + outputDirectory);

            if (exitWhenFinished)
            {
                EditorApplication.Exit(failed ? 2 : 0);
            }
        }

        private static AuditSummaryEntry AuditScene(SceneSpec spec, string outputDirectory)
        {
            if (AssetDatabase.LoadAssetAtPath<SceneAsset>(spec.assetPath) == null)
            {
                throw new FileNotFoundException("NO328 source scene is not imported", spec.assetPath);
            }

            Scene scene = EditorSceneManager.OpenScene(spec.assetPath, OpenSceneMode.Single);
            if (!scene.IsValid() || !scene.isLoaded)
            {
                throw new InvalidOperationException("Unable to load scene: " + spec.assetPath);
            }

            // Collection happens before any temporary capture objects are created.
            SceneAuditReport report = CollectReport(scene, spec);
            string hierarchyPath = Path.Combine(outputDirectory, spec.fileStem + ".hierarchy.txt");
            File.WriteAllText(
                hierarchyPath,
                BuildHierarchyText(scene),
                new UTF8Encoding(false));

            string anchorsPath = Path.Combine(outputDirectory, spec.fileStem + ".anchors.csv");
            File.WriteAllText(
                anchorsPath,
                BuildAnchorCsv(report.obviousAnchors),
                new UTF8Encoding(true));

            string capturePath = Path.Combine(outputDirectory, spec.fileStem + ".baseline.png");
            string rawMismatchPath = Path.Combine(outputDirectory, spec.fileStem + ".raw_urp_mismatch.png");
            CaptureBaseline(scene, report.rendererBounds, rawMismatchPath, false);
            CaptureMetadata capture = CaptureBaseline(scene, report.rendererBounds, capturePath, true);
            report.capturePath = MakeProjectRelative(capturePath);
            report.rawUrpMismatchCapturePath = MakeProjectRelative(rawMismatchPath);
            report.hierarchyPath = MakeProjectRelative(hierarchyPath);
            report.anchorTablePath = MakeProjectRelative(anchorsPath);
            report.captureMaterialTreatment = "TEMPORARY_IN_MEMORY_URP_LIT_CLONES; ORIGINAL_STANDARD_MATERIAL_REFERENCES_RESTORED; SOURCE_SCENE_NOT_SAVED";
            report.captureCameraPosition = capture.position;
            report.captureCameraEulerAngles = capture.eulerAngles;
            report.captureOrthographicSize = capture.orthographicSize;
            report.captureNearClipPlane = capture.nearClipPlane;
            report.captureFarClipPlane = capture.farClipPlane;
            report.sourceSceneSaved = false;
            report.sourceSceneDirtyAfterAudit = scene.isDirty;

            string reportPath = Path.Combine(outputDirectory, spec.fileStem + ".audit.json");
            File.WriteAllText(
                reportPath,
                JsonUtility.ToJson(report, true),
                new UTF8Encoding(false));

            Debug.Log(
                "[NO328SceneAudit] " + spec.fileStem
                + " roots=" + report.rootCount
                + " renderers=" + report.rendererCount
                + " colliders=" + report.colliderCount
                + " missingScripts=" + report.missingScriptComponentCount
                + " materials=" + report.uniqueMaterialCount);

            return new AuditSummaryEntry
            {
                label = spec.fileStem,
                sourceScenePath = spec.assetPath,
                status = "PASS",
                auditReportPath = MakeProjectRelative(reportPath),
                hierarchyPath = MakeProjectRelative(hierarchyPath),
                anchorTablePath = MakeProjectRelative(anchorsPath),
                baselineCapturePath = MakeProjectRelative(capturePath),
                rawUrpMismatchCapturePath = MakeProjectRelative(rawMismatchPath),
                error = string.Empty
            };
        }

        private static SceneAuditReport CollectReport(Scene scene, SceneSpec spec)
        {
            GameObject[] roots = scene.GetRootGameObjects();
            List<GameObject> gameObjects = roots
                .SelectMany(EnumerateHierarchy)
                .ToList();
            List<Renderer> renderers = roots
                .SelectMany(root => root.GetComponentsInChildren<Renderer>(true))
                .Where(renderer => renderer != null)
                .ToList();
            List<Collider> colliders = roots
                .SelectMany(root => root.GetComponentsInChildren<Collider>(true))
                .Where(collider => collider != null)
                .ToList();
            List<Terrain> terrains = roots
                .SelectMany(root => root.GetComponentsInChildren<Terrain>(true))
                .Where(terrain => terrain != null)
                .ToList();
            List<Camera> cameras = roots
                .SelectMany(root => root.GetComponentsInChildren<Camera>(true))
                .Where(camera => camera != null)
                .ToList();
            List<Light> lights = roots
                .SelectMany(root => root.GetComponentsInChildren<Light>(true))
                .Where(light => light != null)
                .ToList();

            BoundsRecord rendererBounds = CalculateRendererBounds(renderers);
            AnchorRecord[] obviousAnchors = CollectObviousAnchors(gameObjects);
            BindingSuggestionSet bindingSuggestions = BuildBindingSuggestions(obviousAnchors, rendererBounds);
            var missingScripts = new List<MissingScriptRecord>();
            int missingScriptCount = 0;
            foreach (GameObject gameObject in gameObjects)
            {
                int count = GameObjectUtility.GetMonoBehavioursWithMissingScriptCount(gameObject);
                if (count <= 0)
                {
                    continue;
                }

                missingScriptCount += count;
                missingScripts.Add(new MissingScriptRecord
                {
                    hierarchyPath = GetHierarchyPath(gameObject.transform),
                    missingComponentCount = count
                });
            }

            var materialRecords = new Dictionary<string, MaterialRecord>(StringComparer.OrdinalIgnoreCase);
            int materialSlots = 0;
            int nullMaterialSlots = 0;
            foreach (Renderer renderer in renderers)
            {
                Material[] materials = renderer.sharedMaterials;
                materialSlots += materials.Length;
                foreach (Material material in materials)
                {
                    if (material == null)
                    {
                        nullMaterialSlots++;
                        continue;
                    }

                    string assetPath = AssetDatabase.GetAssetPath(material);
                    string key = string.IsNullOrEmpty(assetPath)
                        ? "INSTANCE:" + material.GetInstanceID()
                        : assetPath;
                    if (!materialRecords.ContainsKey(key))
                    {
                        materialRecords[key] = new MaterialRecord
                        {
                            name = material.name,
                            assetPath = assetPath,
                            shaderName = material.shader != null ? material.shader.name : "MISSING_SHADER",
                            shaderSupported = material.shader != null && material.shader.isSupported,
                            renderQueue = material.renderQueue
                        };
                    }
                }
            }

            RenderPipelineAsset pipeline = GraphicsSettings.currentRenderPipeline;
            var report = new SceneAuditReport
            {
                toolVersion = ToolVersion,
                auditedAtUtc = DateTime.UtcNow.ToString("o"),
                sourceScenePath = spec.assetPath,
                sourceSceneName = scene.name,
                sourceSceneSaved = false,
                sourceSceneWasDirtyBeforeAudit = scene.isDirty,
                renderPipelineName = pipeline != null ? pipeline.name : "Built-in Render Pipeline",
                renderPipelineType = pipeline != null ? pipeline.GetType().FullName : "Built-in",
                renderPipelineAssetPath = pipeline != null ? AssetDatabase.GetAssetPath(pipeline) : string.Empty,
                rootCount = roots.Length,
                roots = roots
                    .OrderBy(root => root.name, StringComparer.OrdinalIgnoreCase)
                    .Select(root => CreateRootRecord(root))
                    .ToArray(),
                gameObjectCount = gameObjects.Count,
                activeGameObjectCount = gameObjects.Count(gameObject => gameObject.activeInHierarchy),
                rendererCount = renderers.Count,
                activeEnabledRendererCount = renderers.Count(renderer => renderer.enabled && renderer.gameObject.activeInHierarchy),
                rendererTypes = CountByType(renderers),
                rendererBounds = rendererBounds,
                colliderCount = colliders.Count,
                activeEnabledColliderCount = colliders.Count(collider => collider.enabled && collider.gameObject.activeInHierarchy),
                colliderTypes = CountByType(colliders),
                terrainCount = terrains.Count,
                groundCandidates = CollectGroundCandidates(gameObjects, terrains, renderers),
                obviousAnchorCount = obviousAnchors.Length,
                obviousAnchors = obviousAnchors,
                bindingSuggestionBasis = bindingSuggestions.basis,
                suggestedObjectives = bindingSuggestions.objectives,
                suggestedDeploymentZones = bindingSuggestions.deploymentZones,
                cameraCount = cameras.Count,
                cameras = cameras
                    .OrderBy(camera => GetHierarchyPath(camera.transform), StringComparer.OrdinalIgnoreCase)
                    .Select(CreateCameraRecord)
                    .ToArray(),
                lightCount = lights.Count,
                lights = lights
                    .OrderBy(light => GetHierarchyPath(light.transform), StringComparer.OrdinalIgnoreCase)
                    .Select(CreateLightRecord)
                    .ToArray(),
                missingScriptComponentCount = missingScriptCount,
                missingScripts = missingScripts
                    .OrderBy(item => item.hierarchyPath, StringComparer.OrdinalIgnoreCase)
                    .ToArray(),
                materialSlotCount = materialSlots,
                nullMaterialSlotCount = nullMaterialSlots,
                uniqueMaterialCount = materialRecords.Count,
                unsupportedShaderMaterialCount = materialRecords.Values.Count(record => !record.shaderSupported),
                legacyBuiltInStandardMaterialCount = materialRecords.Values.Count(record => record.shaderName == "Standard"),
                activePipelineMaterialCompatibility = pipeline != null
                    && materialRecords.Values.Any(record => record.shaderName == "Standard")
                        ? "INCOMPATIBLE_WITH_ACTIVE_SRP_WITHOUT_MATERIAL_CONVERSION; RAW_CAPTURE_EXPECTED_MAGENTA"
                        : "NO_LEGACY_STANDARD_MISMATCH_DETECTED",
                materials = materialRecords.Values
                    .OrderBy(record => record.assetPath, StringComparer.OrdinalIgnoreCase)
                    .ThenBy(record => record.name, StringComparer.OrdinalIgnoreCase)
                    .ToArray(),
                captureResolution = CaptureWidth + "x" + CaptureHeight,
                captureProjection = "Orthographic",
                capturePitchDegrees = CameraPitch,
                captureYawDegrees = CameraYaw
            };
            return report;
        }

        private static CaptureMetadata CaptureBaseline(
            Scene scene,
            BoundsRecord boundsRecord,
            string outputPath,
            bool useTemporaryUrpMaterialClones)
        {
            if (!boundsRecord.valid)
            {
                throw new InvalidOperationException("Scene has no active renderers to frame: " + scene.path);
            }

            Vector3 center = boundsRecord.center.ToVector3();
            Vector3 size = boundsRecord.size.ToVector3();
            Quaternion rotation = Quaternion.Euler(CameraPitch, CameraYaw, 0f);

            var cameraObject = new GameObject("__NO328_AUDIT_CAMERA__")
            {
                hideFlags = HideFlags.HideAndDontSave
            };
            var lightObject = new GameObject("__NO328_AUDIT_LIGHT__")
            {
                hideFlags = HideFlags.HideAndDontSave
            };

            Light[] originalLights = scene.GetRootGameObjects()
                .SelectMany(root => root.GetComponentsInChildren<Light>(true))
                .Where(light => light != null)
                .ToArray();
            bool[] originalLightStates = originalLights.Select(light => light.enabled).ToArray();

            Color originalAmbientLight = RenderSettings.ambientLight;
            AmbientMode originalAmbientMode = RenderSettings.ambientMode;
            float originalAmbientIntensity = RenderSettings.ambientIntensity;

            RenderTexture renderTexture = null;
            Texture2D image = null;
            RenderTexture previousActive = RenderTexture.active;
            CaptureMetadata metadata = null;
            MaterialOverrideState materialOverrides = null;
            try
            {
                if (useTemporaryUrpMaterialClones)
                {
                    materialOverrides = ApplyTemporaryUrpMaterialClones(scene);
                }

                foreach (Light existingLight in originalLights)
                {
                    existingLight.enabled = false;
                }

                RenderSettings.ambientMode = AmbientMode.Flat;
                RenderSettings.ambientLight = new Color(0.58f, 0.63f, 0.70f, 1f);
                RenderSettings.ambientIntensity = 1f;

                Camera camera = cameraObject.AddComponent<Camera>();
                camera.orthographic = true;
                camera.aspect = (float)CaptureWidth / CaptureHeight;
                camera.clearFlags = CameraClearFlags.SolidColor;
                camera.backgroundColor = new Color(0.47f, 0.61f, 0.69f, 1f);
                camera.allowHDR = false;
                camera.allowMSAA = true;
                camera.cullingMask = ~0;
                camera.transform.rotation = rotation;

                Bounds bounds = new Bounds(center, size);
                float requiredOrthoSize = CalculateOrthographicSize(bounds, rotation, camera.aspect) * 1.08f;
                camera.orthographicSize = Mathf.Max(5f, requiredOrthoSize);
                float distance = Mathf.Max(100f, bounds.size.magnitude * 1.5f);
                Vector3 forward = rotation * Vector3.forward;
                camera.transform.position = center - forward * distance;
                camera.nearClipPlane = 0.1f;
                camera.farClipPlane = distance + Mathf.Max(500f, bounds.size.magnitude * 4f);
                metadata = new CaptureMetadata
                {
                    position = Vector3Record.FromVector(camera.transform.position),
                    eulerAngles = Vector3Record.FromVector(camera.transform.eulerAngles),
                    orthographicSize = camera.orthographicSize,
                    nearClipPlane = camera.nearClipPlane,
                    farClipPlane = camera.farClipPlane
                };

                Light keyLight = lightObject.AddComponent<Light>();
                keyLight.type = LightType.Directional;
                keyLight.color = new Color(1f, 0.955f, 0.86f, 1f);
                keyLight.intensity = 1.15f;
                keyLight.shadows = LightShadows.Soft;
                keyLight.shadowStrength = 0.72f;
                lightObject.transform.rotation = Quaternion.Euler(48f, -32f, 0f);

                renderTexture = new RenderTexture(CaptureWidth, CaptureHeight, 24, RenderTextureFormat.ARGB32)
                {
                    antiAliasing = 1,
                    name = "NO328_Audit_1280x720"
                };
                renderTexture.Create();
                camera.targetTexture = renderTexture;
                camera.Render();

                RenderTexture.active = renderTexture;
                image = new Texture2D(CaptureWidth, CaptureHeight, TextureFormat.RGBA32, false, false);
                image.ReadPixels(new Rect(0, 0, CaptureWidth, CaptureHeight), 0, 0, false);
                image.Apply(false, false);
                File.WriteAllBytes(outputPath, image.EncodeToPNG());
                camera.targetTexture = null;
            }
            finally
            {
                RenderTexture.active = previousActive;
                for (int index = 0; index < originalLights.Length; index++)
                {
                    if (originalLights[index] != null)
                    {
                        originalLights[index].enabled = originalLightStates[index];
                    }
                }

                RenderSettings.ambientLight = originalAmbientLight;
                RenderSettings.ambientMode = originalAmbientMode;
                RenderSettings.ambientIntensity = originalAmbientIntensity;

                if (image != null)
                {
                    UnityEngine.Object.DestroyImmediate(image);
                }

                if (renderTexture != null)
                {
                    renderTexture.Release();
                    UnityEngine.Object.DestroyImmediate(renderTexture);
                }

                UnityEngine.Object.DestroyImmediate(cameraObject);
                UnityEngine.Object.DestroyImmediate(lightObject);
                if (materialOverrides != null)
                {
                    materialOverrides.RestoreAndDispose();
                }
            }

            return metadata;
        }

        private static float CalculateOrthographicSize(Bounds bounds, Quaternion rotation, float aspect)
        {
            Vector3 center = bounds.center;
            Vector3 extents = bounds.extents;
            Vector3 cameraRight = rotation * Vector3.right;
            Vector3 cameraUp = rotation * Vector3.up;
            float maxHorizontal = 0f;
            float maxVertical = 0f;

            for (int x = -1; x <= 1; x += 2)
            {
                for (int y = -1; y <= 1; y += 2)
                {
                    for (int z = -1; z <= 1; z += 2)
                    {
                        Vector3 corner = center + Vector3.Scale(extents, new Vector3(x, y, z));
                        Vector3 delta = corner - center;
                        maxHorizontal = Mathf.Max(maxHorizontal, Mathf.Abs(Vector3.Dot(delta, cameraRight)));
                        maxVertical = Mathf.Max(maxVertical, Mathf.Abs(Vector3.Dot(delta, cameraUp)));
                    }
                }
            }

            return Mathf.Max(maxVertical, maxHorizontal / Mathf.Max(0.01f, aspect));
        }

        private static MaterialOverrideState ApplyTemporaryUrpMaterialClones(Scene scene)
        {
            Shader urpShader = Shader.Find("Universal Render Pipeline/Lit")
                ?? Shader.Find("Universal Render Pipeline/Simple Lit");
            if (urpShader == null)
            {
                throw new InvalidOperationException("URP Lit/Simple Lit shader is unavailable for compatibility capture.");
            }

            var state = new MaterialOverrideState();
            var clones = new Dictionary<Material, Material>();
            Renderer[] renderers = scene.GetRootGameObjects()
                .SelectMany(root => root.GetComponentsInChildren<Renderer>(true))
                .Where(renderer => renderer != null)
                .ToArray();

            foreach (Renderer renderer in renderers)
            {
                Material[] originals = renderer.sharedMaterials;
                var replacements = new Material[originals.Length];
                bool changed = false;
                for (int index = 0; index < originals.Length; index++)
                {
                    Material source = originals[index];
                    if (source == null)
                    {
                        replacements[index] = null;
                        continue;
                    }

                    if (source.shader != null
                        && source.shader.name.StartsWith("Universal Render Pipeline/", StringComparison.Ordinal))
                    {
                        replacements[index] = source;
                        continue;
                    }

                    if (!clones.TryGetValue(source, out Material clone))
                    {
                        clone = CreateUrpPreviewMaterial(source, urpShader);
                        clones.Add(source, clone);
                        state.temporaryMaterials.Add(clone);
                    }

                    replacements[index] = clone;
                    changed = true;
                }

                if (!changed)
                {
                    continue;
                }

                state.rendererRecords.Add(new RendererMaterialRecord
                {
                    renderer = renderer,
                    originalMaterials = originals
                });
                renderer.sharedMaterials = replacements;
            }

            return state;
        }

        private static Material CreateUrpPreviewMaterial(Material source, Shader urpShader)
        {
            var preview = new Material(urpShader)
            {
                name = "__NO328_AUDIT_URP__" + source.name,
                hideFlags = HideFlags.HideAndDontSave,
                enableInstancing = source.enableInstancing
            };

            if (source.HasProperty("_MainTex") && preview.HasProperty("_BaseMap"))
            {
                preview.SetTexture("_BaseMap", source.GetTexture("_MainTex"));
                preview.SetTextureScale("_BaseMap", source.GetTextureScale("_MainTex"));
                preview.SetTextureOffset("_BaseMap", source.GetTextureOffset("_MainTex"));
            }

            if (source.HasProperty("_Color") && preview.HasProperty("_BaseColor"))
            {
                preview.SetColor("_BaseColor", source.GetColor("_Color"));
            }

            if (source.HasProperty("_Metallic") && preview.HasProperty("_Metallic"))
            {
                preview.SetFloat("_Metallic", source.GetFloat("_Metallic"));
            }

            if (source.HasProperty("_Glossiness") && preview.HasProperty("_Smoothness"))
            {
                preview.SetFloat("_Smoothness", source.GetFloat("_Glossiness"));
            }

            if (source.HasProperty("_BumpMap") && preview.HasProperty("_BumpMap"))
            {
                Texture normal = source.GetTexture("_BumpMap");
                preview.SetTexture("_BumpMap", normal);
                if (normal != null)
                {
                    preview.EnableKeyword("_NORMALMAP");
                }
            }

            if (source.HasProperty("_EmissionMap") && preview.HasProperty("_EmissionMap"))
            {
                Texture emission = source.GetTexture("_EmissionMap");
                preview.SetTexture("_EmissionMap", emission);
                if (source.HasProperty("_EmissionColor") && preview.HasProperty("_EmissionColor"))
                {
                    preview.SetColor("_EmissionColor", source.GetColor("_EmissionColor"));
                }

                if (emission != null)
                {
                    preview.EnableKeyword("_EMISSION");
                }
            }

            preview.renderQueue = source.renderQueue;
            return preview;
        }

        private static string BuildAnchorCsv(IEnumerable<AnchorRecord> anchors)
        {
            var builder = new StringBuilder();
            builder.AppendLine("classification,name,hierarchyPath,active,x,y,z,eulerX,eulerY,eulerZ,boundsValid,boundsCenterX,boundsCenterY,boundsCenterZ,boundsSizeX,boundsSizeY,boundsSizeZ");
            foreach (AnchorRecord anchor in anchors)
            {
                Vector3Record boundsCenter = anchor.rendererBounds != null && anchor.rendererBounds.valid
                    ? anchor.rendererBounds.center
                    : new Vector3Record();
                Vector3Record boundsSize = anchor.rendererBounds != null && anchor.rendererBounds.valid
                    ? anchor.rendererBounds.size
                    : new Vector3Record();
                builder.Append(Csv(anchor.classification)).Append(',')
                    .Append(Csv(anchor.name)).Append(',')
                    .Append(Csv(anchor.hierarchyPath)).Append(',')
                    .Append(anchor.activeInHierarchy ? "true" : "false").Append(',')
                    .Append(anchor.worldPosition.x.ToString("R", System.Globalization.CultureInfo.InvariantCulture)).Append(',')
                    .Append(anchor.worldPosition.y.ToString("R", System.Globalization.CultureInfo.InvariantCulture)).Append(',')
                    .Append(anchor.worldPosition.z.ToString("R", System.Globalization.CultureInfo.InvariantCulture)).Append(',')
                    .Append(anchor.worldEulerAngles.x.ToString("R", System.Globalization.CultureInfo.InvariantCulture)).Append(',')
                    .Append(anchor.worldEulerAngles.y.ToString("R", System.Globalization.CultureInfo.InvariantCulture)).Append(',')
                    .Append(anchor.worldEulerAngles.z.ToString("R", System.Globalization.CultureInfo.InvariantCulture)).Append(',')
                    .Append(anchor.rendererBounds != null && anchor.rendererBounds.valid ? "true" : "false").Append(',')
                    .Append(boundsCenter.x.ToString("R", System.Globalization.CultureInfo.InvariantCulture)).Append(',')
                    .Append(boundsCenter.y.ToString("R", System.Globalization.CultureInfo.InvariantCulture)).Append(',')
                    .Append(boundsCenter.z.ToString("R", System.Globalization.CultureInfo.InvariantCulture)).Append(',')
                    .Append(boundsSize.x.ToString("R", System.Globalization.CultureInfo.InvariantCulture)).Append(',')
                    .Append(boundsSize.y.ToString("R", System.Globalization.CultureInfo.InvariantCulture)).Append(',')
                    .Append(boundsSize.z.ToString("R", System.Globalization.CultureInfo.InvariantCulture))
                    .AppendLine();
            }

            return builder.ToString();
        }

        private static string Csv(string value)
        {
            return "\"" + (value ?? string.Empty).Replace("\"", "\"\"") + "\"";
        }

        private static BoundsRecord CalculateRendererBounds(IEnumerable<Renderer> renderers)
        {
            bool hasBounds = false;
            Bounds bounds = default;
            foreach (Renderer renderer in renderers)
            {
                if (!renderer.enabled || !renderer.gameObject.activeInHierarchy)
                {
                    continue;
                }

                if (!hasBounds)
                {
                    bounds = renderer.bounds;
                    hasBounds = true;
                }
                else
                {
                    bounds.Encapsulate(renderer.bounds);
                }
            }

            return hasBounds
                ? BoundsRecord.FromBounds(bounds)
                : new BoundsRecord { valid = false };
        }

        private static RootRecord CreateRootRecord(GameObject root)
        {
            GameObject[] descendants = EnumerateHierarchy(root).ToArray();
            return new RootRecord
            {
                name = root.name,
                activeSelf = root.activeSelf,
                activeInHierarchy = root.activeInHierarchy,
                directChildCount = root.transform.childCount,
                descendantObjectCount = descendants.Length - 1,
                rendererCount = root.GetComponentsInChildren<Renderer>(true).Length,
                colliderCount = root.GetComponentsInChildren<Collider>(true).Length,
                terrainCount = root.GetComponentsInChildren<Terrain>(true).Length,
                componentTypes = root.GetComponents<Component>()
                    .Select(component => component == null ? "MissingScript" : component.GetType().Name)
                    .OrderBy(name => name, StringComparer.OrdinalIgnoreCase)
                    .ToArray()
            };
        }

        private static NamedCount[] CountByType<T>(IEnumerable<T> components) where T : Component
        {
            return components
                .GroupBy(component => component.GetType().Name)
                .OrderBy(group => group.Key, StringComparer.OrdinalIgnoreCase)
                .Select(group => new NamedCount { name = group.Key, count = group.Count() })
                .ToArray();
        }

        private static GroundRecord[] CollectGroundCandidates(
            IEnumerable<GameObject> gameObjects,
            IEnumerable<Terrain> terrains,
            IEnumerable<Renderer> renderers)
        {
            var records = new Dictionary<string, GroundRecord>(StringComparer.OrdinalIgnoreCase);

            foreach (Terrain terrain in terrains)
            {
                string path = GetHierarchyPath(terrain.transform);
                records[path + "|Terrain"] = new GroundRecord
                {
                    hierarchyPath = path,
                    classification = "Terrain",
                    representation = terrain.GetType().Name,
                    colliderTypes = terrain.GetComponents<Collider>().Select(collider => collider.GetType().Name).ToArray(),
                    materialNames = Array.Empty<string>(),
                    bounds = BoundsRecord.FromBounds(terrain.terrainData != null
                        ? new Bounds(terrain.transform.position + terrain.terrainData.size * 0.5f, terrain.terrainData.size)
                        : new Bounds(terrain.transform.position, Vector3.zero))
                };
            }

            foreach (Renderer renderer in renderers)
            {
                string hierarchyPath = GetHierarchyPath(renderer.transform);
                string classification = ClassifyGroundName(hierarchyPath);
                if (classification == null)
                {
                    continue;
                }

                records[hierarchyPath + "|" + renderer.GetType().Name] = new GroundRecord
                {
                    hierarchyPath = hierarchyPath,
                    classification = classification,
                    representation = renderer.GetType().Name,
                    colliderTypes = renderer.GetComponents<Collider>()
                        .Select(collider => collider.GetType().Name)
                        .OrderBy(name => name, StringComparer.OrdinalIgnoreCase)
                        .ToArray(),
                    materialNames = renderer.sharedMaterials
                        .Where(material => material != null)
                        .Select(material => material.name)
                        .Distinct(StringComparer.OrdinalIgnoreCase)
                        .OrderBy(name => name, StringComparer.OrdinalIgnoreCase)
                        .ToArray(),
                    bounds = BoundsRecord.FromBounds(renderer.bounds)
                };
            }

            // Include named ground roots even when the renderer lives on descendants.
            foreach (GameObject gameObject in gameObjects)
            {
                string classification = ClassifyGroundName(gameObject.name);
                string path = GetHierarchyPath(gameObject.transform);
                string key = path + "|NamedRoot";
                if (classification == null || records.ContainsKey(key))
                {
                    continue;
                }

                Renderer[] childRenderers = gameObject.GetComponentsInChildren<Renderer>(true);
                BoundsRecord bounds = CalculateRendererBounds(childRenderers);
                records[key] = new GroundRecord
                {
                    hierarchyPath = path,
                    classification = classification,
                    representation = "NamedHierarchyNode",
                    colliderTypes = gameObject.GetComponentsInChildren<Collider>(true)
                        .Select(collider => collider.GetType().Name)
                        .Distinct()
                        .OrderBy(name => name, StringComparer.OrdinalIgnoreCase)
                        .ToArray(),
                    materialNames = childRenderers
                        .SelectMany(renderer => renderer.sharedMaterials)
                        .Where(material => material != null)
                        .Select(material => material.name)
                        .Distinct(StringComparer.OrdinalIgnoreCase)
                        .OrderBy(name => name, StringComparer.OrdinalIgnoreCase)
                        .ToArray(),
                    bounds = bounds
                };
            }

            return records.Values
                .OrderBy(record => record.classification, StringComparer.OrdinalIgnoreCase)
                .ThenBy(record => record.hierarchyPath, StringComparer.OrdinalIgnoreCase)
                .ToArray();
        }

        private static AnchorRecord[] CollectObviousAnchors(IEnumerable<GameObject> gameObjects)
        {
            var anchors = new List<AnchorRecord>();
            foreach (GameObject gameObject in gameObjects)
            {
                string classification = ClassifyAnchorName(gameObject.name);
                if (classification == null)
                {
                    continue;
                }

                Renderer[] childRenderers = gameObject.GetComponentsInChildren<Renderer>(true);
                anchors.Add(new AnchorRecord
                {
                    classification = classification,
                    name = gameObject.name,
                    hierarchyPath = GetHierarchyPath(gameObject.transform),
                    activeInHierarchy = gameObject.activeInHierarchy,
                    worldPosition = Vector3Record.FromVector(gameObject.transform.position),
                    worldEulerAngles = Vector3Record.FromVector(gameObject.transform.eulerAngles),
                    rendererBounds = CalculateRendererBounds(childRenderers),
                    componentTypes = gameObject.GetComponents<Component>()
                        .Select(component => component == null ? "MissingScript" : component.GetType().Name)
                        .OrderBy(name => name, StringComparer.OrdinalIgnoreCase)
                        .ToArray()
                });
            }

            return anchors
                .OrderBy(anchor => anchor.classification, StringComparer.OrdinalIgnoreCase)
                .ThenBy(anchor => anchor.hierarchyPath, StringComparer.OrdinalIgnoreCase)
                .ToArray();
        }

        private static string ClassifyAnchorName(string value)
        {
            string lower = value.ToLowerInvariant().Replace("_", string.Empty).Replace(" ", string.Empty);
            if (lower.Contains("buildingpoint") || lower.Contains("buildpoint"))
            {
                return "BuildingPoint";
            }

            if (lower.Contains("endflag"))
            {
                return "EndFlag";
            }

            if (lower.Contains("bridge"))
            {
                return "Bridge";
            }

            if (lower.Contains("gateset"))
            {
                return "GateSet";
            }

            if (lower.Contains("warpgate"))
            {
                return "WarpGate";
            }

            if (lower.Contains("gate"))
            {
                return "Gate";
            }

            if (lower.Contains("tower"))
            {
                return "Tower";
            }

            return null;
        }

        private static BindingSuggestionSet BuildBindingSuggestions(
            AnchorRecord[] anchors,
            BoundsRecord rendererBounds)
        {
            var result = new BindingSuggestionSet
            {
                basis = "AUDIT_HEURISTIC_ONLY: Objectives use distinct original BuildingPoint transforms nearest a central command target and three surrounding functional targets. Deployment zones use distinct original EndFlag transforms at the +Z/+X/-Z/-X extremes. Exact points preserve source-scene transforms, but walkability, gameplay distance, camera readability and path connectivity still require runtime validation before production binding. Unity axes assumed X=east/west, Z=north/south."
            };

            if (!rendererBounds.valid)
            {
                result.objectives = Array.Empty<BindingSuggestionRecord>();
                result.deploymentZones = Array.Empty<BindingSuggestionRecord>();
                return result;
            }

            Vector3 center = rendererBounds.center.ToVector3();
            Vector3 size = rendererBounds.size.ToVector3();

            List<AnchorRecord> objectiveCandidates = DistinctAnchorsByPosition(
                anchors.Where(anchor => anchor.classification == "BuildingPoint"));
            if (objectiveCandidates.Count < 4)
            {
                objectiveCandidates.AddRange(DistinctAnchorsByPosition(
                    anchors.Where(anchor => anchor.classification == "GateSet" || anchor.classification == "Tower"))
                    .Where(anchor => !ContainsPosition(objectiveCandidates, anchor.worldPosition.ToVector3())));
            }

            var objectives = new List<BindingSuggestionRecord>();
            var objectiveTargets = new[]
            {
                new SuggestionTarget("COMMAND", center, "nearest original BuildingPoint to renderer-bounds center"),
                new SuggestionTarget("BARRACKS", center + new Vector3(-size.x * 0.22f, 0f, size.z * 0.18f), "nearest remaining BuildingPoint to north-west central functional target"),
                new SuggestionTarget("WORKSHOP", center + new Vector3(size.x * 0.22f, 0f, size.z * 0.15f), "nearest remaining BuildingPoint to north-east central functional target"),
                new SuggestionTarget("GRANARY", center + new Vector3(0f, 0f, -size.z * 0.22f), "nearest remaining BuildingPoint to south central functional target")
            };
            foreach (SuggestionTarget target in objectiveTargets)
            {
                AnchorRecord selected = SelectNearestXZ(objectiveCandidates, target.position);
                if (selected == null)
                {
                    continue;
                }

                objectiveCandidates.Remove(selected);
                objectives.Add(CreateSuggestion(target.label, selected, target.method));
            }

            List<AnchorRecord> deploymentCandidates = DistinctAnchorsByPosition(
                anchors.Where(anchor => anchor.classification == "EndFlag"));
            if (deploymentCandidates.Count < 4)
            {
                deploymentCandidates.AddRange(DistinctAnchorsByPosition(
                    anchors.Where(anchor => anchor.classification == "Bridge" || anchor.classification == "GateSet"))
                    .Where(anchor => !ContainsPosition(deploymentCandidates, anchor.worldPosition.ToVector3())));
            }

            var deployments = new List<BindingSuggestionRecord>();
            var directions = new[]
            {
                new DirectionTarget("NORTH", new Vector2(0f, 1f), "+Z extreme original EndFlag"),
                new DirectionTarget("EAST", new Vector2(1f, 0f), "+X extreme original EndFlag"),
                new DirectionTarget("SOUTH", new Vector2(0f, -1f), "-Z extreme original EndFlag"),
                new DirectionTarget("WEST", new Vector2(-1f, 0f), "-X extreme original EndFlag")
            };
            foreach (DirectionTarget direction in directions)
            {
                AnchorRecord selected = SelectDirectionalExtreme(deploymentCandidates, center, direction.direction);
                if (selected == null)
                {
                    continue;
                }

                deploymentCandidates.Remove(selected);
                deployments.Add(CreateSuggestion(direction.label, selected, direction.method));
            }

            result.objectives = objectives.ToArray();
            result.deploymentZones = deployments.ToArray();
            return result;
        }

        private static List<AnchorRecord> DistinctAnchorsByPosition(IEnumerable<AnchorRecord> source)
        {
            var result = new List<AnchorRecord>();
            foreach (AnchorRecord anchor in source.OrderBy(item => item.hierarchyPath, StringComparer.OrdinalIgnoreCase))
            {
                if (!ContainsPosition(result, anchor.worldPosition.ToVector3()))
                {
                    result.Add(anchor);
                }
            }

            return result;
        }

        private static bool ContainsPosition(IEnumerable<AnchorRecord> anchors, Vector3 position)
        {
            return anchors.Any(anchor =>
            {
                Vector3 existing = anchor.worldPosition.ToVector3();
                return new Vector2(existing.x - position.x, existing.z - position.z).sqrMagnitude < 0.01f;
            });
        }

        private static AnchorRecord SelectNearestXZ(IEnumerable<AnchorRecord> candidates, Vector3 target)
        {
            return candidates
                .OrderBy(candidate =>
                {
                    Vector3 position = candidate.worldPosition.ToVector3();
                    return new Vector2(position.x - target.x, position.z - target.z).sqrMagnitude;
                })
                .ThenBy(candidate => candidate.hierarchyPath, StringComparer.OrdinalIgnoreCase)
                .FirstOrDefault();
        }

        private static AnchorRecord SelectDirectionalExtreme(
            IEnumerable<AnchorRecord> candidates,
            Vector3 center,
            Vector2 direction)
        {
            return candidates
                .OrderByDescending(candidate =>
                {
                    Vector3 position = candidate.worldPosition.ToVector3();
                    return Vector2.Dot(new Vector2(position.x - center.x, position.z - center.z), direction);
                })
                .ThenBy(candidate => candidate.hierarchyPath, StringComparer.OrdinalIgnoreCase)
                .FirstOrDefault();
        }

        private static BindingSuggestionRecord CreateSuggestion(
            string label,
            AnchorRecord anchor,
            string method)
        {
            return new BindingSuggestionRecord
            {
                label = label,
                worldPosition = anchor.worldPosition,
                sourceAnchorPath = anchor.hierarchyPath,
                sourceAnchorClass = anchor.classification,
                selectionMethod = method,
                confidence = "STATIC_SCENE_AUDIT_RECOMMENDATION_REQUIRES_RUNTIME_NAVIGATION_VALIDATION"
            };
        }

        private static string ClassifyGroundName(string value)
        {
            string lower = value.ToLowerInvariant();
            if (lower.Contains("river") || lower.Contains("water") || lower.Contains("lake"))
            {
                return "WaterOrRiverMesh";
            }

            if (lower.Contains("bridge"))
            {
                return "BridgeSurface";
            }

            if (lower.Contains("road") || lower.Contains("path"))
            {
                return "RoadOrPathMesh";
            }

            if (lower.Contains("ground") || lower.Contains("terrain") || lower.Contains("floor"))
            {
                return "GroundMesh";
            }

            return null;
        }

        private static CameraRecord CreateCameraRecord(Camera camera)
        {
            return new CameraRecord
            {
                hierarchyPath = GetHierarchyPath(camera.transform),
                activeAndEnabled = camera.isActiveAndEnabled,
                orthographic = camera.orthographic,
                fieldOfView = camera.fieldOfView,
                orthographicSize = camera.orthographicSize,
                nearClipPlane = camera.nearClipPlane,
                farClipPlane = camera.farClipPlane,
                position = Vector3Record.FromVector(camera.transform.position),
                eulerAngles = Vector3Record.FromVector(camera.transform.eulerAngles),
                clearFlags = camera.clearFlags.ToString(),
                backgroundColor = ColorUtility.ToHtmlStringRGBA(camera.backgroundColor)
            };
        }

        private static LightRecord CreateLightRecord(Light light)
        {
            return new LightRecord
            {
                hierarchyPath = GetHierarchyPath(light.transform),
                activeAndEnabled = light.isActiveAndEnabled,
                lightType = light.type.ToString(),
                intensity = light.intensity,
                range = light.range,
                shadows = light.shadows.ToString(),
                color = ColorUtility.ToHtmlStringRGBA(light.color),
                position = Vector3Record.FromVector(light.transform.position),
                eulerAngles = Vector3Record.FromVector(light.transform.eulerAngles)
            };
        }

        private static string BuildHierarchyText(Scene scene)
        {
            var builder = new StringBuilder();
            builder.AppendLine("NO328 ORIGINAL SCENE HIERARCHY AUDIT");
            builder.AppendLine("Source: " + scene.path);
            builder.AppendLine("Generated UTC: " + DateTime.UtcNow.ToString("o"));
            builder.AppendLine("Source scene saved by audit: FALSE");
            builder.AppendLine();
            foreach (GameObject root in scene.GetRootGameObjects().OrderBy(item => item.name, StringComparer.OrdinalIgnoreCase))
            {
                AppendHierarchy(builder, root.transform, 0);
            }

            return builder.ToString();
        }

        private static void AppendHierarchy(StringBuilder builder, Transform transform, int depth)
        {
            builder.Append(' ', depth * 2);
            builder.Append(transform.gameObject.activeSelf ? "[A] " : "[I] ");
            builder.Append(transform.name);
            Component[] components = transform.GetComponents<Component>();
            if (components.Length > 1)
            {
                builder.Append("  <");
                builder.Append(string.Join(", ", components
                    .Where(component => !(component is Transform))
                    .Select(component => component == null ? "MissingScript" : component.GetType().Name)));
                builder.Append('>');
            }

            builder.AppendLine();
            for (int index = 0; index < transform.childCount; index++)
            {
                AppendHierarchy(builder, transform.GetChild(index), depth + 1);
            }
        }

        private static IEnumerable<GameObject> EnumerateHierarchy(GameObject root)
        {
            yield return root;
            for (int index = 0; index < root.transform.childCount; index++)
            {
                foreach (GameObject child in EnumerateHierarchy(root.transform.GetChild(index).gameObject))
                {
                    yield return child;
                }
            }
        }

        private static string GetHierarchyPath(Transform transform)
        {
            var names = new Stack<string>();
            Transform cursor = transform;
            while (cursor != null)
            {
                names.Push(cursor.name);
                cursor = cursor.parent;
            }

            return string.Join("/", names);
        }

        private static string MakeProjectRelative(string absolutePath)
        {
            string projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            Uri rootUri = new Uri(projectRoot.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar);
            Uri pathUri = new Uri(Path.GetFullPath(absolutePath));
            return Uri.UnescapeDataString(rootUri.MakeRelativeUri(pathUri).ToString()).Replace('/', Path.DirectorySeparatorChar);
        }

        private sealed class SceneSpec
        {
            public readonly string fileStem;
            public readonly string assetPath;

            public SceneSpec(string fileStem, string assetPath)
            {
                this.fileStem = fileStem;
                this.assetPath = assetPath;
            }
        }

        [Serializable]
        private sealed class AuditSummary
        {
            public string toolVersion;
            public string generatedAtUtc;
            public string resolution;
            public string cameraProjection;
            public float cameraPitchDegrees;
            public float cameraYawDegrees;
            public bool sourceScenesSaved;
            public AuditSummaryEntry[] entries;
        }

        [Serializable]
        private sealed class AuditSummaryEntry
        {
            public string label;
            public string sourceScenePath;
            public string status;
            public string auditReportPath;
            public string hierarchyPath;
            public string anchorTablePath;
            public string baselineCapturePath;
            public string rawUrpMismatchCapturePath;
            public string error;
        }

        [Serializable]
        private sealed class SceneAuditReport
        {
            public string toolVersion;
            public string auditedAtUtc;
            public string sourceScenePath;
            public string sourceSceneName;
            public bool sourceSceneWasDirtyBeforeAudit;
            public bool sourceSceneDirtyAfterAudit;
            public bool sourceSceneSaved;
            public string renderPipelineName;
            public string renderPipelineType;
            public string renderPipelineAssetPath;
            public int rootCount;
            public RootRecord[] roots;
            public int gameObjectCount;
            public int activeGameObjectCount;
            public int rendererCount;
            public int activeEnabledRendererCount;
            public NamedCount[] rendererTypes;
            public BoundsRecord rendererBounds;
            public int colliderCount;
            public int activeEnabledColliderCount;
            public NamedCount[] colliderTypes;
            public int terrainCount;
            public GroundRecord[] groundCandidates;
            public int obviousAnchorCount;
            public AnchorRecord[] obviousAnchors;
            public string bindingSuggestionBasis;
            public BindingSuggestionRecord[] suggestedObjectives;
            public BindingSuggestionRecord[] suggestedDeploymentZones;
            public int cameraCount;
            public CameraRecord[] cameras;
            public int lightCount;
            public LightRecord[] lights;
            public int missingScriptComponentCount;
            public MissingScriptRecord[] missingScripts;
            public int materialSlotCount;
            public int nullMaterialSlotCount;
            public int uniqueMaterialCount;
            public int unsupportedShaderMaterialCount;
            public int legacyBuiltInStandardMaterialCount;
            public string activePipelineMaterialCompatibility;
            public MaterialRecord[] materials;
            public string captureResolution;
            public string captureProjection;
            public float capturePitchDegrees;
            public float captureYawDegrees;
            public Vector3Record captureCameraPosition;
            public Vector3Record captureCameraEulerAngles;
            public float captureOrthographicSize;
            public float captureNearClipPlane;
            public float captureFarClipPlane;
            public string capturePath;
            public string rawUrpMismatchCapturePath;
            public string captureMaterialTreatment;
            public string hierarchyPath;
            public string anchorTablePath;
        }

        [Serializable]
        private sealed class RootRecord
        {
            public string name;
            public bool activeSelf;
            public bool activeInHierarchy;
            public int directChildCount;
            public int descendantObjectCount;
            public int rendererCount;
            public int colliderCount;
            public int terrainCount;
            public string[] componentTypes;
        }

        [Serializable]
        private sealed class NamedCount
        {
            public string name;
            public int count;
        }

        [Serializable]
        private sealed class MaterialRecord
        {
            public string name;
            public string assetPath;
            public string shaderName;
            public bool shaderSupported;
            public int renderQueue;
        }

        [Serializable]
        private sealed class MissingScriptRecord
        {
            public string hierarchyPath;
            public int missingComponentCount;
        }

        [Serializable]
        private sealed class GroundRecord
        {
            public string hierarchyPath;
            public string classification;
            public string representation;
            public string[] colliderTypes;
            public string[] materialNames;
            public BoundsRecord bounds;
        }

        [Serializable]
        private sealed class AnchorRecord
        {
            public string classification;
            public string name;
            public string hierarchyPath;
            public bool activeInHierarchy;
            public Vector3Record worldPosition;
            public Vector3Record worldEulerAngles;
            public BoundsRecord rendererBounds;
            public string[] componentTypes;
        }

        [Serializable]
        private sealed class BindingSuggestionRecord
        {
            public string label;
            public Vector3Record worldPosition;
            public string sourceAnchorPath;
            public string sourceAnchorClass;
            public string selectionMethod;
            public string confidence;
        }

        private sealed class BindingSuggestionSet
        {
            public string basis;
            public BindingSuggestionRecord[] objectives;
            public BindingSuggestionRecord[] deploymentZones;
        }

        private sealed class SuggestionTarget
        {
            public readonly string label;
            public readonly Vector3 position;
            public readonly string method;

            public SuggestionTarget(string label, Vector3 position, string method)
            {
                this.label = label;
                this.position = position;
                this.method = method;
            }
        }

        private sealed class DirectionTarget
        {
            public readonly string label;
            public readonly Vector2 direction;
            public readonly string method;

            public DirectionTarget(string label, Vector2 direction, string method)
            {
                this.label = label;
                this.direction = direction;
                this.method = method;
            }
        }

        private sealed class CaptureMetadata
        {
            public Vector3Record position;
            public Vector3Record eulerAngles;
            public float orthographicSize;
            public float nearClipPlane;
            public float farClipPlane;
        }

        private sealed class RendererMaterialRecord
        {
            public Renderer renderer;
            public Material[] originalMaterials;
        }

        private sealed class MaterialOverrideState
        {
            public readonly List<RendererMaterialRecord> rendererRecords = new List<RendererMaterialRecord>();
            public readonly List<Material> temporaryMaterials = new List<Material>();

            public void RestoreAndDispose()
            {
                foreach (RendererMaterialRecord record in rendererRecords)
                {
                    if (record.renderer != null)
                    {
                        record.renderer.sharedMaterials = record.originalMaterials;
                    }
                }

                foreach (Material material in temporaryMaterials)
                {
                    if (material != null)
                    {
                        UnityEngine.Object.DestroyImmediate(material);
                    }
                }
            }
        }

        [Serializable]
        private sealed class CameraRecord
        {
            public string hierarchyPath;
            public bool activeAndEnabled;
            public bool orthographic;
            public float fieldOfView;
            public float orthographicSize;
            public float nearClipPlane;
            public float farClipPlane;
            public Vector3Record position;
            public Vector3Record eulerAngles;
            public string clearFlags;
            public string backgroundColor;
        }

        [Serializable]
        private sealed class LightRecord
        {
            public string hierarchyPath;
            public bool activeAndEnabled;
            public string lightType;
            public float intensity;
            public float range;
            public string shadows;
            public string color;
            public Vector3Record position;
            public Vector3Record eulerAngles;
        }

        [Serializable]
        private sealed class BoundsRecord
        {
            public bool valid;
            public Vector3Record center;
            public Vector3Record size;
            public Vector3Record min;
            public Vector3Record max;

            public static BoundsRecord FromBounds(Bounds bounds)
            {
                return new BoundsRecord
                {
                    valid = true,
                    center = Vector3Record.FromVector(bounds.center),
                    size = Vector3Record.FromVector(bounds.size),
                    min = Vector3Record.FromVector(bounds.min),
                    max = Vector3Record.FromVector(bounds.max)
                };
            }
        }

        [Serializable]
        private sealed class Vector3Record
        {
            public float x;
            public float y;
            public float z;

            public static Vector3Record FromVector(Vector3 value)
            {
                return new Vector3Record { x = value.x, y = value.y, z = value.z };
            }

            public Vector3 ToVector3()
            {
                return new Vector3(x, y, z);
            }
        }
    }
}
