using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace StrategyDefense.NO328OriginalRestore
{
    [Serializable]
    public sealed class NO328ReviewAnnotation
    {
        public string id;
        public string label;
        public Vector3 worldPosition;
        public Color color = Color.white;
        public Vector2 labelOffset = new Vector2(12f, -26f);
    }

    [Serializable]
    internal sealed class NO328RuntimeCaptureRecord
    {
        public string task = "NO328_ORIGINAL_ENVIRONMENT_RESTORE_AND_GAMEPLAY_BINDING";
        public string generatedAtUtc;
        public string engineVersion;
        public string activeScene;
        public string stage;
        public string sourceSceneSha256;
        public string productionSceneSha256;
        public string[] screenshots;
        public string[] screenshotSha256;
        public string resolution;
        public string cameraProjection;
        public Vector3 cameraPosition;
        public Vector3 cameraEulerAngles;
        public float orthographicSize;
        public bool gameplayMarkersVisible;
        public string gameplayConnectionState;
        public string result;
        public string notes;
    }

    /// <summary>
    /// Captures the real Windows Player framebuffer for the untouched visual
    /// reference and the clean production derivative.  It never starts the
    /// gameplay bridge and never changes gameplay state.
    /// </summary>
    public sealed class NO328OriginalEnvironmentReviewCapture : MonoBehaviour
    {
        public const string OriginalStage = "ORIGINAL_REFERENCE";
        public const string ProductionStage = "PRODUCTION_CLEAN";

        public string stage = OriginalStage;
        public string nextSceneName = string.Empty;
        public Camera reviewCamera;
        public Font chineseFont;
        public string sourceSceneSha256 = string.Empty;
        public string productionSceneSha256 = string.Empty;
        public bool gameplayMarkersVisible;
        public NO328ReviewAnnotation[] annotations = Array.Empty<NO328ReviewAnnotation>();
        public Vector3[] mainRouteWorldPoints = Array.Empty<Vector3>();
        public Vector3[] flankRouteWorldPoints = Array.Empty<Vector3>();

        private bool showAnnotations;
        private GUIStyle labelStyle;
        private GUIStyle titleStyle;

        private IEnumerator Start()
        {
            Application.runInBackground = true;
            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = 60;
            if (reviewCamera == null) reviewCamera = Camera.main;

            for (int index = 0; index < 45; index++) yield return new WaitForEndOfFrame();

            if (string.Equals(stage, OriginalStage, StringComparison.Ordinal))
            {
                yield return Capture("01_NO328_ORIGINAL_RUNTIME.png");
                if (!string.IsNullOrEmpty(nextSceneName))
                    SceneManager.LoadScene(nextSceneName, LoadSceneMode.Single);
                yield break;
            }

            yield return Capture("02_NO328_PRODUCTION_CLEAN_RUNTIME.png");
            showAnnotations = true;
            for (int index = 0; index < 12; index++) yield return new WaitForEndOfFrame();
            yield return Capture("03_NO328_BINDING_ANNOTATED.png");
            WriteRuntimeRecord();
        }

        private IEnumerator Capture(string fileName)
        {
            string directory = EvidenceDirectory();
            Directory.CreateDirectory(directory);
            string path = Path.Combine(directory, fileName);
            if (File.Exists(path)) File.Delete(path);
            yield return new WaitForEndOfFrame();
            ScreenCapture.CaptureScreenshot(path);

            float deadline = Time.realtimeSinceStartup + 20f;
            while ((!File.Exists(path) || new FileInfo(path).Length == 0L)
                   && Time.realtimeSinceStartup < deadline)
                yield return null;

            if (!File.Exists(path) || new FileInfo(path).Length == 0L)
                Debug.LogError("[NO328_ORIGINAL_RESTORE_CAPTURE_FAILED] " + path);
            else
                Debug.Log("[NO328_ORIGINAL_RESTORE_CAPTURE_READY] " + path);
        }

        private void OnGUI()
        {
            if (!showAnnotations || reviewCamera == null) return;
            EnsureStyles();

            DrawPanel(new Rect(18f, 16f, 630f, 62f), new Color(0.02f, 0.08f, 0.12f, 0.82f));
            GUI.Label(new Rect(32f, 24f, 600f, 30f), "NO328 原环境：候选攻守区域（仅审阅标注）", titleStyle);
            GUI.Label(new Rect(32f, 50f, 600f, 22f), "蓝/黄线：可达候选（穿真实桥、部分待道路校准）；尚未写入 Simulation", labelStyle);

            DrawRoute(mainRouteWorldPoints, new Color(0.10f, 0.78f, 1f, 0.95f), 5f);
            DrawRoute(flankRouteWorldPoints, new Color(1f, 0.72f, 0.10f, 0.95f), 4f);

            foreach (NO328ReviewAnnotation annotation in annotations ?? Array.Empty<NO328ReviewAnnotation>())
            {
                Vector2 point = ToGui(annotation.worldPosition);
                DrawPanel(new Rect(point.x - 6f, point.y - 6f, 12f, 12f), annotation.color);
                Vector2 labelPoint = point + annotation.labelOffset;
                Vector2 size = labelStyle.CalcSize(new GUIContent(annotation.label));
                Rect background = new Rect(labelPoint.x - 7f, labelPoint.y - 4f, size.x + 14f, size.y + 8f);
                DrawPanel(background, new Color(0.02f, 0.05f, 0.07f, 0.84f));
                GUI.Label(new Rect(labelPoint.x, labelPoint.y, size.x, size.y), annotation.label, labelStyle);
            }
        }

        private void EnsureStyles()
        {
            if (labelStyle != null) return;
            labelStyle = new GUIStyle(GUI.skin.label)
            {
                font = chineseFont,
                fontSize = 18,
                fontStyle = FontStyle.Bold,
                alignment = TextAnchor.MiddleLeft
            };
            labelStyle.normal.textColor = Color.white;
            titleStyle = new GUIStyle(labelStyle)
            {
                fontSize = 23
            };
        }

        private void DrawRoute(IReadOnlyList<Vector3> points, Color color, float width)
        {
            if (points == null || points.Count < 2) return;
            for (int index = 0; index < points.Count - 1; index++)
                DrawLine(ToGui(points[index]), ToGui(points[index + 1]), color, width);
        }

        private Vector2 ToGui(Vector3 world)
        {
            Vector3 screen = reviewCamera.WorldToScreenPoint(world);
            return new Vector2(screen.x, Screen.height - screen.y);
        }

        private static void DrawPanel(Rect rect, Color color)
        {
            Color previous = GUI.color;
            GUI.color = color;
            GUI.DrawTexture(rect, Texture2D.whiteTexture);
            GUI.color = previous;
        }

        private static void DrawLine(Vector2 from, Vector2 to, Color color, float width)
        {
            Matrix4x4 previousMatrix = GUI.matrix;
            Color previousColor = GUI.color;
            Vector2 delta = to - from;
            float angle = Mathf.Atan2(delta.y, delta.x) * Mathf.Rad2Deg;
            GUI.color = color;
            GUIUtility.RotateAroundPivot(angle, from);
            GUI.DrawTexture(new Rect(from.x, from.y - width * 0.5f, delta.magnitude, width), Texture2D.whiteTexture);
            GUI.matrix = previousMatrix;
            GUI.color = previousColor;
        }

        private void WriteRuntimeRecord()
        {
            string directory = EvidenceDirectory();
            string[] names =
            {
                "01_NO328_ORIGINAL_RUNTIME.png",
                "02_NO328_PRODUCTION_CLEAN_RUNTIME.png",
                "03_NO328_BINDING_ANNOTATED.png"
            };
            string[] hashes = names.Select(name =>
            {
                string path = Path.Combine(directory, name);
                return File.Exists(path) ? Sha256(path) : "MISSING";
            }).ToArray();
            var record = new NO328RuntimeCaptureRecord
            {
                generatedAtUtc = DateTime.UtcNow.ToString("O"),
                engineVersion = Application.unityVersion,
                activeScene = SceneManager.GetActiveScene().path,
                stage = stage,
                sourceSceneSha256 = sourceSceneSha256,
                productionSceneSha256 = productionSceneSha256,
                screenshots = names,
                screenshotSha256 = hashes,
                resolution = Screen.width + "x" + Screen.height,
                cameraProjection = reviewCamera != null && reviewCamera.orthographic ? "Orthographic" : "Perspective",
                cameraPosition = reviewCamera != null ? reviewCamera.transform.position : Vector3.zero,
                cameraEulerAngles = reviewCamera != null ? reviewCamera.transform.eulerAngles : Vector3.zero,
                orthographicSize = reviewCamera != null ? reviewCamera.orthographicSize : 0f,
                gameplayMarkersVisible = gameplayMarkersVisible,
                gameplayConnectionState = "NOT_STARTED_BY_DESIGN_PENDING_USER_ENVIRONMENT_CONFIRMATION",
                result = hashes.All(hash => !string.Equals(hash, "MISSING", StringComparison.Ordinal))
                    ? "CAPTURE_COMPLETE"
                    : "CAPTURE_INCOMPLETE",
                notes = "Real Windows Player framebuffer captures. The annotated frame is review-only and does not alter the clean scene."
            };
            File.WriteAllText(
                Path.Combine(directory, "NO328_ORIGINAL_RESTORE_RUNTIME.json"),
                JsonUtility.ToJson(record, true) + "\n",
                new UTF8Encoding(false));
            Debug.Log("[NO328_ORIGINAL_RESTORE_RUNTIME_READY] " + directory);
        }

        private static string EvidenceDirectory()
        {
            string[] args = Environment.GetCommandLineArgs();
            for (int index = 0; index < args.Length - 1; index++)
                if (string.Equals(args[index], "-originalRestoreEvidenceDir", StringComparison.OrdinalIgnoreCase))
                    return Path.GetFullPath(args[index + 1]);
            return Path.Combine(Directory.GetParent(Application.dataPath)?.FullName ?? Application.dataPath, "Evidence");
        }

        private static string Sha256(string path)
        {
            using (SHA256 algorithm = SHA256.Create())
            using (FileStream stream = File.OpenRead(path))
                return string.Concat(algorithm.ComputeHash(stream).Select(value => value.ToString("x2")));
        }
    }
}
