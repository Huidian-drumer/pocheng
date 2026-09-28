using System;
using System.Collections;
using System.IO;
using System.Text;
using UnityEngine;
using UnityEngine.Networking;

namespace StrategyDefense.NO328
{
    /// <summary>
    /// Loads the exact canonical MapGameplayDefinition JSON copied into
    /// StreamingAssets. There is no Resources fallback and no second scene-only
    /// layout schema.
    /// </summary>
    public sealed class NO328MapGameplayDefinitionLoader : MonoBehaviour
    {
        public const string CanonicalRelativePath =
            "config/maps/MAP01_FRONTIER_VILLAGE_NO328_RUSH_RIVER_V1.json";

        [Tooltip("Path relative to Application.streamingAssetsPath. Keep this aligned with the canonical config/maps file.")]
        public string streamingAssetsRelativePath = CanonicalRelativePath;
        public bool loadOnAwake = true;

        private NO328MapGameplayDefinition definition;
        private NO328LayoutHandshake handshake = NO328LayoutHandshake.NotReady;
        private bool loading;
        private string loadedSource = string.Empty;
        private string error = string.Empty;
        private string[] validationErrors = Array.Empty<string>();

        public event Action<NO328MapGameplayDefinition> DefinitionLoaded;
        public event Action<string> DefinitionFailed;

        public bool IsLoading => loading;
        public bool IsReady => definition != null && handshake.IsReady && validationErrors.Length == 0;
        public NO328MapGameplayDefinition Definition => definition;
        public NO328LayoutHandshake Handshake => handshake;
        public string MapId => handshake.MapId;
        public string LayoutId => handshake.LayoutId;
        public string LayoutVersion => handshake.LayoutVersion;
        public string ContentHash => handshake.ContentHash;
        public string LoadedSource => loadedSource;
        public string Error => error;
        public string[] ValidationErrors => (string[])validationErrors.Clone();

        private void Awake()
        {
            if (loadOnAwake) Reload();
        }

        public void Reload()
        {
            if (loading)
            {
                Debug.LogWarning("NO328 layout load is already in progress.", this);
                return;
            }
            loading = true;
            StartCoroutine(LoadDefinition());
        }

        public bool MatchesLayout(
            string expectedMapId,
            string expectedLayoutId,
            string expectedLayoutVersion,
            string expectedContentHash,
            out string mismatch)
        {
            if (!IsReady)
            {
                mismatch = "NO328 layout is not ready: "
                    + (string.IsNullOrEmpty(error) ? "not loaded" : error);
                return false;
            }
            if (!string.Equals(MapId, expectedMapId, StringComparison.Ordinal))
            {
                mismatch = "mapId mismatch. expected=" + expectedMapId + " actual=" + MapId;
                return false;
            }
            if (!string.Equals(LayoutId, expectedLayoutId, StringComparison.Ordinal))
            {
                mismatch = "layoutId mismatch. expected=" + expectedLayoutId + " actual=" + LayoutId;
                return false;
            }
            if (!string.Equals(LayoutVersion, expectedLayoutVersion, StringComparison.Ordinal))
            {
                mismatch = "layoutVersion mismatch. expected=" + expectedLayoutVersion
                    + " actual=" + LayoutVersion;
                return false;
            }
            if (!string.Equals(ContentHash, expectedContentHash, StringComparison.Ordinal))
            {
                mismatch = "contentHash mismatch. expected=" + expectedContentHash
                    + " actual=" + ContentHash;
                return false;
            }
            mismatch = string.Empty;
            return true;
        }

        public bool ContainsPlayablePoint(NO328Point2Dto point)
        {
            if (!IsReady || point == null) return false;
            NO328Point2Dto[] polygon = definition.groundNavigation.playableArea;
            bool inside = false;
            for (int index = 0, previous = polygon.Length - 1;
                 index < polygon.Length;
                 previous = index++)
            {
                NO328Point2Dto current = polygon[index];
                NO328Point2Dto prior = polygon[previous];
                bool crosses = (current.y > point.y) != (prior.y > point.y);
                float divisor = prior.y - current.y;
                if (Mathf.Abs(divisor) < Mathf.Epsilon) divisor = Mathf.Epsilon;
                float intersectionX = (prior.x - current.x) * (point.y - current.y)
                    / divisor + current.x;
                if (crosses && point.x < intersectionX) inside = !inside;
            }
            return inside;
        }

        private IEnumerator LoadDefinition()
        {
            definition = null;
            handshake = NO328LayoutHandshake.NotReady;
            loadedSource = string.Empty;
            error = string.Empty;
            validationErrors = Array.Empty<string>();

            if (!IsSafeRelativeStreamingPath(streamingAssetsRelativePath))
            {
                Fail("StreamingAssets path must be a safe relative path: "
                    + streamingAssetsRelativePath);
                loading = false;
                yield break;
            }

            string location = BuildStreamingAssetsLocation(streamingAssetsRelativePath);
            loadedSource = location;
            byte[] bytes = null;
            if (IsUri(location))
            {
                using (UnityWebRequest request = UnityWebRequest.Get(location))
                {
                    yield return request.SendWebRequest();
                    if (request.result != UnityWebRequest.Result.Success)
                    {
                        Fail("Unable to read canonical StreamingAssets layout JSON: "
                            + request.error);
                        loading = false;
                        yield break;
                    }
                    bytes = request.downloadHandler != null
                        ? request.downloadHandler.data
                        : null;
                }
            }
            else
            {
                try
                {
                    if (!File.Exists(location))
                    {
                        Fail("Canonical StreamingAssets layout JSON does not exist: " + location);
                        loading = false;
                        yield break;
                    }
                    bytes = File.ReadAllBytes(location);
                }
                catch (Exception exception)
                {
                    Fail("Unable to read canonical StreamingAssets layout JSON: "
                        + exception.Message);
                    loading = false;
                    yield break;
                }
            }

            if (bytes == null || bytes.Length == 0)
            {
                Fail("Canonical NO328 layout JSON is empty.");
                loading = false;
                yield break;
            }

            NO328MapGameplayDefinition parsed;
            try
            {
                parsed = JsonUtility.FromJson<NO328MapGameplayDefinition>(
                    Encoding.UTF8.GetString(bytes));
            }
            catch (Exception exception)
            {
                Fail("Canonical NO328 layout JSON could not be parsed: "
                    + exception.Message);
                loading = false;
                yield break;
            }

            validationErrors = NO328MapGameplayDefinitionValidator.Validate(parsed);
            if (validationErrors.Length > 0)
            {
                Fail("Canonical NO328 layout validation failed: "
                    + string.Join(" | ", validationErrors));
                loading = false;
                yield break;
            }

            definition = parsed;
            handshake = new NO328LayoutHandshake(
                true,
                definition.mapId,
                definition.layoutId,
                definition.layoutVersion,
                definition.contentHash);
            loading = false;
            Debug.Log("[NO328_LAYOUT_READY] map=" + MapId
                + " layout=" + LayoutId
                + " version=" + LayoutVersion
                + " contentHash=" + ContentHash
                + " source=" + loadedSource, this);
            DefinitionLoaded?.Invoke(definition);
        }

        private void Fail(string message)
        {
            definition = null;
            handshake = NO328LayoutHandshake.NotReady;
            error = message ?? "Unknown NO328 layout load failure.";
            Debug.LogError("[NO328_LAYOUT_FAILED] " + error, this);
            DefinitionFailed?.Invoke(error);
        }

        private static string BuildStreamingAssetsLocation(string relativePath)
        {
            string normalized = relativePath.Replace('\\', '/').TrimStart('/');
            string root = Application.streamingAssetsPath;
            if (IsUri(root)) return root.TrimEnd('/') + "/" + normalized;
            return Path.GetFullPath(Path.Combine(
                root,
                normalized.Replace('/', Path.DirectorySeparatorChar)));
        }

        private static bool IsSafeRelativeStreamingPath(string value)
        {
            if (string.IsNullOrWhiteSpace(value) || Path.IsPathRooted(value)) return false;
            string[] segments = value.Replace('\\', '/').Split('/');
            foreach (string segment in segments)
            {
                if (string.IsNullOrWhiteSpace(segment) || segment == "." || segment == "..")
                    return false;
            }
            return true;
        }

        private static bool IsUri(string value)
        {
            return !string.IsNullOrEmpty(value)
                && value.IndexOf("://", StringComparison.Ordinal) >= 0;
        }
    }
}
