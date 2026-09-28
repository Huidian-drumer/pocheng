using System;
using System.Collections.Generic;

namespace StrategyDefense.NO328
{
    // These DTO field names intentionally mirror src/game/g2/types.ts exactly.
    // JsonUtility cannot deserialize a dictionary, so the two TypeScript Records
    // use explicit fields with the canonical record keys instead of an alternate
    // array schema.
    [Serializable]
    public sealed class NO328Point2Dto
    {
        public float x;
        public float y;
    }

    [Serializable]
    public sealed class NO328WorldPoint3Dto
    {
        public float x;
        public float y;
        public float z;
    }

    [Serializable]
    public sealed class NO328WorldSizeDto
    {
        public float width;
        public float height;
    }

    [Serializable]
    public sealed class NO328CircularZoneDto
    {
        public NO328Point2Dto center = new NO328Point2Dto();
        public float radius;
    }

    [Serializable]
    public sealed class NO328CoordinateMappingDto
    {
        public NO328Point2Dto gameplayOrigin = new NO328Point2Dto();
        public NO328WorldPoint3Dto worldOrigin = new NO328WorldPoint3Dto();
        public NO328WorldPoint3Dto gameXWorldAxis = new NO328WorldPoint3Dto();
        public NO328WorldPoint3Dto gameYWorldAxis = new NO328WorldPoint3Dto();
        public float worldUnitsPerGameplayUnit;
        public string north;
    }

    [Serializable]
    public sealed class NO328GroundObstacleDto
    {
        public string id;
        public NO328Point2Dto[] points = Array.Empty<NO328Point2Dto>();
    }

    [Serializable]
    public sealed class NO328GroundNavigationDto
    {
        public NO328WorldSizeDto bounds = new NO328WorldSizeDto();
        public NO328Point2Dto[] playableArea = Array.Empty<NO328Point2Dto>();
        public NO328GroundObstacleDto[] obstacles = Array.Empty<NO328GroundObstacleDto>();
        public float gridSize;

        internal void NormalizeNullCollections()
        {
            if (playableArea == null) playableArea = Array.Empty<NO328Point2Dto>();
            if (obstacles == null) obstacles = Array.Empty<NO328GroundObstacleDto>();
            foreach (NO328GroundObstacleDto obstacle in obstacles)
            {
                if (obstacle != null && obstacle.points == null)
                    obstacle.points = Array.Empty<NO328Point2Dto>();
            }
        }
    }

    [Serializable]
    public sealed class NO328CameraBoundsDto
    {
        public float minX;
        public float maxX;
        public float minY;
        public float maxY;
        public NO328Point2Dto defaultFocus = new NO328Point2Dto();
        public NO328Point2Dto overviewFocus = new NO328Point2Dto();
    }

    [Serializable]
    public sealed class NO328RallyDefinitionDto
    {
        public string id;
        public string label;
        public NO328Point2Dto anchor = new NO328Point2Dto();
        public NO328CircularZoneDto deploymentZone = new NO328CircularZoneDto();
        public NO328CircularZoneDto protectedZone = new NO328CircularZoneDto();
        public float localVisionRadius;
        public NO328Point2Dto[] approachWaypoints = Array.Empty<NO328Point2Dto>();
        public string initialObjectiveId;
    }

    [Serializable]
    public sealed class NO328RallyRecordDto
    {
        public NO328RallyDefinitionDto NORTH_RALLY;
        public NO328RallyDefinitionDto EAST_RALLY;
        public NO328RallyDefinitionDto SOUTH_RALLY;
        public NO328RallyDefinitionDto WEST_RALLY;

        public NO328RallyDefinitionDto[] Values => new[]
        {
            NORTH_RALLY, EAST_RALLY, SOUTH_RALLY, WEST_RALLY
        };

        public NO328RallyDefinitionDto Find(string id)
        {
            switch (id)
            {
                case "NORTH_RALLY": return NORTH_RALLY;
                case "EAST_RALLY": return EAST_RALLY;
                case "SOUTH_RALLY": return SOUTH_RALLY;
                case "WEST_RALLY": return WEST_RALLY;
                default: return null;
            }
        }
    }

    [Serializable]
    public sealed class NO328ObjectiveDefinitionDto
    {
        public string id;
        public string label;
        public string kind;
        public NO328Point2Dto position = new NO328Point2Dto();
        public float radius;
        public float captureSeconds;
    }

    [Serializable]
    public sealed class NO328ObjectiveRecordDto
    {
        public NO328ObjectiveDefinitionDto COMMAND;
        public NO328ObjectiveDefinitionDto BARRACKS;
        public NO328ObjectiveDefinitionDto WORKSHOP;
        public NO328ObjectiveDefinitionDto GRANARY;

        public NO328ObjectiveDefinitionDto[] Values => new[]
        {
            COMMAND, BARRACKS, WORKSHOP, GRANARY
        };

        public NO328ObjectiveDefinitionDto Find(string id)
        {
            switch (id)
            {
                case "COMMAND": return COMMAND;
                case "BARRACKS": return BARRACKS;
                case "WORKSHOP": return WORKSHOP;
                case "GRANARY": return GRANARY;
                default: return null;
            }
        }
    }

    [Serializable]
    public sealed class NO328GarrisonAnchorsDto
    {
        public NO328Point2Dto commandShield = new NO328Point2Dto();
        public NO328Point2Dto commandArcher = new NO328Point2Dto();
        public NO328Point2Dto barracks = new NO328Point2Dto();
        public NO328Point2Dto workshop = new NO328Point2Dto();
        public NO328Point2Dto granary = new NO328Point2Dto();
        public NO328Point2Dto reserveInfantry = new NO328Point2Dto();
        public NO328Point2Dto reserveSpearman = new NO328Point2Dto();
    }

    [Serializable]
    public sealed class NO328DefenseDefinitionDto
    {
        public NO328GarrisonAnchorsDto garrisonAnchors = new NO328GarrisonAnchorsDto();
        public NO328Point2Dto reserveAnchor = new NO328Point2Dto();
        public NO328CircularZoneDto supplyArea = new NO328CircularZoneDto();
        public NO328Point2Dto[] reinforcementSpawnPoints = Array.Empty<NO328Point2Dto>();
        public NO328Point2Dto commandDefenseAnchor = new NO328Point2Dto();

        internal void NormalizeNullCollections()
        {
            if (reinforcementSpawnPoints == null)
                reinforcementSpawnPoints = Array.Empty<NO328Point2Dto>();
        }
    }

    /// <summary>
    /// JsonUtility-compatible projection of the canonical schema-v1
    /// MapGameplayDefinition. This is a read-only presentation copy, never a
    /// second gameplay authority inside Tuanjie.
    /// </summary>
    [Serializable]
    public sealed class NO328MapGameplayDefinition
    {
        public int schemaVersion;
        public string mapId;
        public string layoutId;
        public string layoutVersion;
        public string contentHash;
        public string orientationKey;
        public NO328WorldSizeDto world = new NO328WorldSizeDto();
        public NO328CoordinateMappingDto coordinateMapping = new NO328CoordinateMappingDto();
        public NO328CameraBoundsDto cameraBounds = new NO328CameraBoundsDto();
        public NO328GroundNavigationDto groundNavigation = new NO328GroundNavigationDto();
        public NO328Point2Dto[] villageDefenseArea = Array.Empty<NO328Point2Dto>();
        public NO328RallyRecordDto rallies = new NO328RallyRecordDto();
        public NO328ObjectiveRecordDto objectives = new NO328ObjectiveRecordDto();
        public NO328DefenseDefinitionDto defense = new NO328DefenseDefinitionDto();

        internal void NormalizeNullCollections()
        {
            if (villageDefenseArea == null) villageDefenseArea = Array.Empty<NO328Point2Dto>();
            groundNavigation?.NormalizeNullCollections();
            defense?.NormalizeNullCollections();
            if (rallies != null)
            {
                foreach (NO328RallyDefinitionDto rally in rallies.Values)
                {
                    if (rally != null && rally.approachWaypoints == null)
                        rally.approachWaypoints = Array.Empty<NO328Point2Dto>();
                }
            }
        }
    }

    /// <summary>Immutable fields used for the runtime layout handshake.</summary>
    public readonly struct NO328LayoutHandshake
    {
        public NO328LayoutHandshake(
            bool ready,
            string mapId,
            string layoutId,
            string layoutVersion,
            string contentHash)
        {
            IsReady = ready;
            MapId = mapId ?? string.Empty;
            LayoutId = layoutId ?? string.Empty;
            LayoutVersion = layoutVersion ?? string.Empty;
            ContentHash = contentHash ?? string.Empty;
        }

        public bool IsReady { get; }
        public string MapId { get; }
        public string LayoutId { get; }
        public string LayoutVersion { get; }
        public string ContentHash { get; }

        public static NO328LayoutHandshake NotReady => new NO328LayoutHandshake(
            false, string.Empty, string.Empty, string.Empty, string.Empty);
    }

    internal static class NO328MapGameplayDefinitionValidator
    {
        private static readonly string[] RallyIds =
        {
            "NORTH_RALLY", "EAST_RALLY", "SOUTH_RALLY", "WEST_RALLY"
        };

        private static readonly string[] ObjectiveIds =
        {
            "COMMAND", "BARRACKS", "WORKSHOP", "GRANARY"
        };

        public static string[] Validate(NO328MapGameplayDefinition value)
        {
            var errors = new List<string>();
            if (value == null) return new[] { "MapGameplayDefinition is null." };
            value.NormalizeNullCollections();

            if (value.schemaVersion != 1) errors.Add("schemaVersion must be 1.");
            if (!string.Equals(value.mapId, "MAP01_FRONTIER_VILLAGE", StringComparison.Ordinal))
                errors.Add("mapId must be MAP01_FRONTIER_VILLAGE.");
            RequireText(value.layoutId, "layoutId", errors);
            RequireText(value.layoutVersion, "layoutVersion", errors);
            RequireText(value.contentHash, "contentHash", errors);
            if (!string.Equals(value.orientationKey, "FIXED_WORLD_NORTH", StringComparison.Ordinal))
                errors.Add("orientationKey must be FIXED_WORLD_NORTH.");

            ValidateWorldSize(value.world, "world", errors);
            ValidateCoordinateMapping(value.coordinateMapping, errors);
            ValidateCameraBounds(value.cameraBounds, value.world, errors);
            ValidateGroundNavigation(value.groundNavigation, value.world, errors);
            ValidatePolygon(value.villageDefenseArea, "villageDefenseArea", errors);
            ValidateRallies(value.rallies, value.world, errors);
            ValidateObjectives(value.objectives, value.world, errors);
            ValidateDefense(value.defense, value.world, errors);
            return errors.ToArray();
        }

        private static void ValidateCoordinateMapping(
            NO328CoordinateMappingDto mapping,
            ICollection<string> errors)
        {
            if (mapping == null)
            {
                errors.Add("coordinateMapping is required.");
                return;
            }
            RequirePoint(mapping.gameplayOrigin, "coordinateMapping.gameplayOrigin", errors);
            RequireWorldPoint(mapping.worldOrigin, "coordinateMapping.worldOrigin", errors);
            RequireWorldAxis(mapping.gameXWorldAxis, "coordinateMapping.gameXWorldAxis", errors);
            RequireWorldAxis(mapping.gameYWorldAxis, "coordinateMapping.gameYWorldAxis", errors);
            RequirePositive(mapping.worldUnitsPerGameplayUnit,
                "coordinateMapping.worldUnitsPerGameplayUnit", errors);
            if (!string.Equals(mapping.north, "NEGATIVE_GAME_Y", StringComparison.Ordinal))
                errors.Add("coordinateMapping.north must be NEGATIVE_GAME_Y.");

            if (mapping.gameXWorldAxis != null && mapping.gameYWorldAxis != null)
            {
                float determinant = mapping.gameXWorldAxis.x * mapping.gameYWorldAxis.z
                    - mapping.gameXWorldAxis.z * mapping.gameYWorldAxis.x;
                if (IsFinite(determinant) && Math.Abs(determinant) <= 0.000001f)
                    errors.Add("coordinateMapping axes must be independent on the world XZ plane.");
            }
        }

        private static void ValidateGroundNavigation(
            NO328GroundNavigationDto navigation,
            NO328WorldSizeDto world,
            ICollection<string> errors)
        {
            if (navigation == null)
            {
                errors.Add("groundNavigation is required.");
                return;
            }
            ValidateWorldSize(navigation.bounds, "groundNavigation.bounds", errors);
            if (navigation.bounds != null && world != null
                && IsFinite(navigation.bounds.width) && IsFinite(navigation.bounds.height)
                && IsFinite(world.width) && IsFinite(world.height)
                && (navigation.bounds.width != world.width || navigation.bounds.height != world.height))
                errors.Add("groundNavigation.bounds must exactly match world dimensions.");
            RequirePositive(navigation.gridSize, "groundNavigation.gridSize", errors);
            ValidatePolygon(navigation.playableArea, "groundNavigation.playableArea", errors);
            var ids = new HashSet<string>(StringComparer.Ordinal);
            foreach (NO328GroundObstacleDto obstacle in navigation.obstacles)
            {
                if (obstacle == null)
                {
                    errors.Add("groundNavigation.obstacles contains a null entry.");
                    continue;
                }
                RequireUnique(obstacle.id, "groundNavigation obstacle id", ids, errors);
                ValidatePolygon(obstacle.points,
                    "groundNavigation.obstacles." + (obstacle.id ?? "<null>") + ".points", errors);
            }
        }

        private static void ValidateCameraBounds(
            NO328CameraBoundsDto camera,
            NO328WorldSizeDto world,
            ICollection<string> errors)
        {
            if (camera == null)
            {
                errors.Add("cameraBounds is required.");
                return;
            }
            RequireFinite(camera.minX, "cameraBounds.minX", errors);
            RequireFinite(camera.maxX, "cameraBounds.maxX", errors);
            RequireFinite(camera.minY, "cameraBounds.minY", errors);
            RequireFinite(camera.maxY, "cameraBounds.maxY", errors);
            if (IsFinite(camera.minX) && IsFinite(camera.maxX) && camera.maxX <= camera.minX)
                errors.Add("cameraBounds.maxX must be greater than minX.");
            if (IsFinite(camera.minY) && IsFinite(camera.maxY) && camera.maxY <= camera.minY)
                errors.Add("cameraBounds.maxY must be greater than minY.");
            if (world != null && IsFinite(world.width) && IsFinite(world.height)
                && IsFinite(camera.minX) && IsFinite(camera.minY)
                && IsFinite(camera.maxX) && IsFinite(camera.maxY)
                && (camera.minX < 0f || camera.minY < 0f
                    || camera.maxX > world.width || camera.maxY > world.height))
                errors.Add("cameraBounds must remain inside world bounds.");
            RequirePointInWorld(camera.defaultFocus, world, "cameraBounds.defaultFocus", errors);
            RequirePointInWorld(camera.overviewFocus, world, "cameraBounds.overviewFocus", errors);
        }

        private static void ValidateRallies(
            NO328RallyRecordDto record,
            NO328WorldSizeDto world,
            ICollection<string> errors)
        {
            if (record == null)
            {
                errors.Add("rallies is required.");
                return;
            }
            foreach (string id in RallyIds)
            {
                NO328RallyDefinitionDto rally = record.Find(id);
                if (rally == null || !string.Equals(rally.id, id, StringComparison.Ordinal))
                {
                    errors.Add("Missing or mismatched Rally definition: " + id + ".");
                    continue;
                }
                RequireText(rally.label, "rallies." + id + ".label", errors);
                RequirePointInWorld(rally.anchor, world, "rallies." + id + ".anchor", errors);
                ValidateCircularZone(rally.deploymentZone, world,
                    "rallies." + id + ".deploymentZone", errors);
                ValidateCircularZone(rally.protectedZone, world,
                    "rallies." + id + ".protectedZone", errors);
                RequirePositive(rally.localVisionRadius,
                    "rallies." + id + ".localVisionRadius", errors);
                if (!Contains(ObjectiveIds, rally.initialObjectiveId))
                    errors.Add("rallies." + id + ".initialObjectiveId is invalid.");
                if (rally.approachWaypoints == null || rally.approachWaypoints.Length != 2)
                {
                    errors.Add("rallies." + id + ".approachWaypoints must contain exactly two points.");
                    continue;
                }
                for (int index = 0; index < rally.approachWaypoints.Length; index++)
                    RequirePointInWorld(rally.approachWaypoints[index], world,
                        "rallies." + id + ".approachWaypoints[" + index + "]", errors);
            }
        }

        private static void ValidateObjectives(
            NO328ObjectiveRecordDto record,
            NO328WorldSizeDto world,
            ICollection<string> errors)
        {
            if (record == null)
            {
                errors.Add("objectives is required.");
                return;
            }
            foreach (string id in ObjectiveIds)
            {
                NO328ObjectiveDefinitionDto objective = record.Find(id);
                if (objective == null || !string.Equals(objective.id, id, StringComparison.Ordinal))
                {
                    errors.Add("Missing or mismatched Objective definition: " + id + ".");
                    continue;
                }
                RequireText(objective.label, "objectives." + id + ".label", errors);
                string expectedKind = id == "COMMAND" ? "PRIMARY" : "SECONDARY";
                if (!string.Equals(objective.kind, expectedKind, StringComparison.Ordinal))
                    errors.Add("objectives." + id + ".kind must be " + expectedKind + ".");
                RequirePointInWorld(objective.position, world,
                    "objectives." + id + ".position", errors);
                RequirePositive(objective.radius, "objectives." + id + ".radius", errors);
                RequirePositive(objective.captureSeconds,
                    "objectives." + id + ".captureSeconds", errors);
            }
        }

        private static void ValidateDefense(
            NO328DefenseDefinitionDto defense,
            NO328WorldSizeDto world,
            ICollection<string> errors)
        {
            if (defense == null)
            {
                errors.Add("defense is required.");
                return;
            }
            NO328GarrisonAnchorsDto anchors = defense.garrisonAnchors;
            if (anchors == null)
            {
                errors.Add("defense.garrisonAnchors is required.");
            }
            else
            {
                RequirePointInWorld(anchors.commandShield, world,
                    "defense.garrisonAnchors.commandShield", errors);
                RequirePointInWorld(anchors.commandArcher, world,
                    "defense.garrisonAnchors.commandArcher", errors);
                RequirePointInWorld(anchors.barracks, world,
                    "defense.garrisonAnchors.barracks", errors);
                RequirePointInWorld(anchors.workshop, world,
                    "defense.garrisonAnchors.workshop", errors);
                RequirePointInWorld(anchors.granary, world,
                    "defense.garrisonAnchors.granary", errors);
                RequirePointInWorld(anchors.reserveInfantry, world,
                    "defense.garrisonAnchors.reserveInfantry", errors);
                RequirePointInWorld(anchors.reserveSpearman, world,
                    "defense.garrisonAnchors.reserveSpearman", errors);
            }
            RequirePointInWorld(defense.reserveAnchor, world, "defense.reserveAnchor", errors);
            ValidateCircularZone(defense.supplyArea, world, "defense.supplyArea", errors);
            if (defense.reinforcementSpawnPoints == null
                || defense.reinforcementSpawnPoints.Length == 0)
            {
                errors.Add("defense.reinforcementSpawnPoints must not be empty.");
            }
            else
            {
                for (int index = 0; index < defense.reinforcementSpawnPoints.Length; index++)
                    RequirePointInWorld(defense.reinforcementSpawnPoints[index], world,
                        "defense.reinforcementSpawnPoints[" + index + "]", errors);
            }
            RequirePointInWorld(defense.commandDefenseAnchor, world,
                "defense.commandDefenseAnchor", errors);
        }

        private static void ValidateCircularZone(
            NO328CircularZoneDto zone,
            NO328WorldSizeDto world,
            string path,
            ICollection<string> errors)
        {
            if (zone == null)
            {
                errors.Add(path + " is required.");
                return;
            }
            RequirePointInWorld(zone.center, world, path + ".center", errors);
            RequirePositive(zone.radius, path + ".radius", errors);
        }

        private static void ValidatePolygon(
            NO328Point2Dto[] points,
            string path,
            ICollection<string> errors)
        {
            if (points == null || points.Length < 3)
            {
                errors.Add(path + " must contain at least three points.");
                return;
            }
            for (int index = 0; index < points.Length; index++)
                RequirePoint(points[index], path + "[" + index + "]", errors);
        }

        private static void ValidateWorldSize(
            NO328WorldSizeDto value,
            string path,
            ICollection<string> errors)
        {
            if (value == null)
            {
                errors.Add(path + " is required.");
                return;
            }
            RequirePositive(value.width, path + ".width", errors);
            RequirePositive(value.height, path + ".height", errors);
        }

        private static void RequirePointInWorld(
            NO328Point2Dto point,
            NO328WorldSizeDto world,
            string path,
            ICollection<string> errors)
        {
            RequirePoint(point, path, errors);
            if (point == null || world == null || !IsFinite(point.x) || !IsFinite(point.y)
                || !IsFinite(world.width) || !IsFinite(world.height)) return;
            if (point.x < 0f || point.y < 0f || point.x > world.width || point.y > world.height)
                errors.Add(path + " must be inside world bounds.");
        }

        private static void RequireWorldAxis(
            NO328WorldPoint3Dto value,
            string path,
            ICollection<string> errors)
        {
            RequireWorldPoint(value, path, errors);
            if (value != null && IsFinite(value.x) && IsFinite(value.y) && IsFinite(value.z)
                && Math.Sqrt(value.x * value.x + value.y * value.y + value.z * value.z) <= double.Epsilon)
                errors.Add(path + " must not be a zero vector.");
        }

        private static void RequireWorldPoint(
            NO328WorldPoint3Dto value,
            string path,
            ICollection<string> errors)
        {
            if (value == null)
            {
                errors.Add(path + " is required.");
                return;
            }
            RequireFinite(value.x, path + ".x", errors);
            RequireFinite(value.y, path + ".y", errors);
            RequireFinite(value.z, path + ".z", errors);
        }

        private static void RequirePoint(
            NO328Point2Dto value,
            string path,
            ICollection<string> errors)
        {
            if (value == null)
            {
                errors.Add(path + " is required.");
                return;
            }
            RequireFinite(value.x, path + ".x", errors);
            RequireFinite(value.y, path + ".y", errors);
        }

        private static void RequireUnique(
            string value,
            string path,
            ISet<string> values,
            ICollection<string> errors)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                errors.Add(path + " is required.");
                return;
            }
            if (!values.Add(value)) errors.Add(path + " is duplicated: " + value);
        }

        private static void RequireText(string value, string path, ICollection<string> errors)
        {
            if (string.IsNullOrWhiteSpace(value)) errors.Add(path + " is required.");
        }

        private static void RequirePositive(float value, string path, ICollection<string> errors)
        {
            RequireFinite(value, path, errors);
            if (IsFinite(value) && value <= 0f) errors.Add(path + " must be greater than zero.");
        }

        private static void RequireFinite(float value, string path, ICollection<string> errors)
        {
            if (!IsFinite(value)) errors.Add(path + " must be finite.");
        }

        private static bool IsFinite(float value)
        {
            return !float.IsNaN(value) && !float.IsInfinity(value);
        }

        private static bool Contains(string[] values, string candidate)
        {
            foreach (string value in values)
                if (string.Equals(value, candidate, StringComparison.Ordinal)) return true;
            return false;
        }
    }
}
