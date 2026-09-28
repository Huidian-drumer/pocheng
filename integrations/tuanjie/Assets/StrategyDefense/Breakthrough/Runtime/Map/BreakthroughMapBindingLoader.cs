using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using UnityEngine;
using UnityEngine.Networking;

namespace StrategyDefense.Breakthrough
{
    /// <summary>
    /// Loads the canonical breakthrough binding from StreamingAssets. The root
    /// repository config remains the authoring authority; the Player copy must be
    /// byte-identical and is verified by the Editor builder.
    /// </summary>
    public sealed class BreakthroughMapBindingLoader : MonoBehaviour
    {
        public const string CanonicalFileName = "NO328_CORE_VISIBLE_STATION_LIVENESS_FIX_V1.json";

        public string relativePath = "config/maps/" + CanonicalFileName;
        public bool loadOnAwake = true;

        public BreakthroughMapBindingDefinition Definition { get; private set; }
        public bool IsLoading { get; private set; }
        public bool IsReady => Definition != null && string.IsNullOrEmpty(Error);
        public string Error { get; private set; } = string.Empty;

        public BreakthroughLayoutHandshake Handshake => IsReady
            ? new BreakthroughLayoutHandshake(
                Definition.mapId,
                Definition.layoutId,
                Definition.mapLayoutVersion,
                Definition.contentHash)
            : BreakthroughLayoutHandshake.NotReady;

        private void Awake()
        {
            if (loadOnAwake) StartCoroutine(Load());
        }

        public IEnumerator Load()
        {
            if (IsLoading) yield break;
            IsLoading = true;
            Error = string.Empty;
            Definition = null;
            string path = Path.Combine(Application.streamingAssetsPath, relativePath);
            string json = string.Empty;

            if (path.Contains("://") || path.Contains(":\\"))
            {
                // A Windows drive path contains ':\\' but is directly readable.
                if (File.Exists(path)) json = File.ReadAllText(path);
                else
                {
                    using (UnityWebRequest request = UnityWebRequest.Get(path))
                    {
                        yield return request.SendWebRequest();
                        if (request.result == UnityWebRequest.Result.Success)
                            json = request.downloadHandler.text;
                        else
                            Error = request.error ?? "Unable to load breakthrough map binding.";
                    }
                }
            }
            else if (File.Exists(path))
            {
                json = File.ReadAllText(path);
            }
            else
            {
                Error = "Breakthrough map binding is missing: " + path;
            }

            if (string.IsNullOrEmpty(Error))
            {
                try
                {
                    BreakthroughMapBindingDefinition parsed =
                        JsonUtility.FromJson<BreakthroughMapBindingDefinition>(json);
                    List<string> errors = Validate(parsed);
                    if (errors.Count > 0) Error = string.Join(" | ", errors);
                    else Definition = parsed;
                }
                catch (Exception exception)
                {
                    Error = "Breakthrough map binding JSON rejected: " + exception.Message;
                }
            }

            IsLoading = false;
            if (IsReady)
                Debug.Log("[BREAKTHROUGH_MAP_READY] layout=" + Definition.layoutId
                    + " version=" + Definition.mapLayoutVersion
                    + " hash=" + Definition.contentHash);
            else
                Debug.LogError("[BREAKTHROUGH_MAP_FAILED] " + Error);
        }

        public bool Matches(
            string mapId,
            string layoutId,
            string mapLayoutVersion,
            string contentHash,
            out string mismatch)
        {
            if (!IsReady)
            {
                mismatch = "Canonical breakthrough binding is not ready: " + Error;
                return false;
            }
            BreakthroughLayoutHandshake expected = Handshake;
            if (!string.Equals(expected.MapId, mapId, StringComparison.Ordinal)
                || !string.Equals(expected.LayoutId, layoutId, StringComparison.Ordinal)
                || !string.Equals(expected.MapLayoutVersion, mapLayoutVersion, StringComparison.Ordinal)
                || !string.Equals(expected.ContentHash, contentHash, StringComparison.Ordinal))
            {
                mismatch = "expected=" + expected.MapId + "/" + expected.LayoutId + "/"
                    + expected.MapLayoutVersion + "/" + expected.ContentHash
                    + " actual=" + mapId + "/" + layoutId + "/"
                    + mapLayoutVersion + "/" + contentHash;
                return false;
            }
            mismatch = string.Empty;
            return true;
        }

        private static List<string> Validate(BreakthroughMapBindingDefinition value)
        {
            var errors = new List<string>();
            if (value == null)
            {
                errors.Add("Root object is required.");
                return errors;
            }
            if (value.schemaVersion != 1) errors.Add("schemaVersion must be 1.");
            Require(value.modeId, "modeId", errors);
            Require(value.mapId, "mapId", errors);
            Require(value.layoutId, "layoutId", errors);
            Require(value.mapLayoutVersion, "mapLayoutVersion", errors);
            Require(value.contentHash, "contentHash", errors);
            if (value.coordinateMapping == null
                || value.coordinateMapping.worldUnitsPerGameplayUnit <= 0f)
                errors.Add("coordinateMapping with a positive scale is required.");
            if (value.deploymentZones == null
                || value.deploymentZones.DEPLOY_MAIN == null
                || value.deploymentZones.DEPLOY_FLANK == null)
                errors.Add("DEPLOY_MAIN and DEPLOY_FLANK are required.");
            if (value.structures == null
                || value.structures.TOWER_01 == null
                || value.structures.CORE_01 == null)
                errors.Add("TOWER_01 and CORE_01 are required.");
            else
            {
                ValidateStructure(value.structures.TOWER_01, "TOWER_01", errors);
                ValidateStructure(value.structures.CORE_01, "CORE_01", errors);
            }
            if (value.defenderAnchors == null) errors.Add("defenderAnchors is required.");
            if (value.approaches == null
                || value.approaches.MAIN_APPROACH == null
                || value.approaches.MAIN_APPROACH.Length < 2
                || value.approaches.FLANK_APPROACH == null
                || value.approaches.FLANK_APPROACH.Length < 2)
                errors.Add("Both approach paths require at least two points.");
            return errors;
        }

        private static void ValidateStructure(
            BreakthroughStructureDto structure,
            string expectedId,
            ICollection<string> errors)
        {
            if (!string.Equals(structure.id, expectedId, StringComparison.Ordinal))
                errors.Add(expectedId + ".id mismatch.");
            if (structure.center == null) errors.Add(expectedId + ".center is required.");
            if (structure.footprint == null || structure.footprint.Length < 3)
                errors.Add(expectedId + ".footprint requires at least three points.");
            if (structure.attackStations == null || structure.attackStations.Length == 0)
                errors.Add(expectedId + ".attackStations must not be empty.");
            Require(structure.sceneObjectPath, expectedId + ".sceneObjectPath", errors);
        }

        private static void Require(string value, string field, ICollection<string> errors)
        {
            if (string.IsNullOrWhiteSpace(value)) errors.Add(field + " is required.");
        }
    }
}
