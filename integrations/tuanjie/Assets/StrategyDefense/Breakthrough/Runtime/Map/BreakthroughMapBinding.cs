using System;

namespace StrategyDefense.Breakthrough
{
    [Serializable]
    public sealed class BreakthroughPoint2Dto
    {
        public float x;
        public float y;
    }

    [Serializable]
    public sealed class BreakthroughWorldPoint3Dto
    {
        public float x;
        public float y;
        public float z;
    }

    [Serializable]
    public sealed class BreakthroughWorldSizeDto
    {
        public float width;
        public float height;
    }

    [Serializable]
    public sealed class BreakthroughCoordinateMappingDto
    {
        public BreakthroughPoint2Dto gameplayOrigin;
        public BreakthroughWorldPoint3Dto worldOrigin;
        public BreakthroughWorldPoint3Dto gameXWorldAxis;
        public BreakthroughWorldPoint3Dto gameYWorldAxis;
        public float worldUnitsPerGameplayUnit;
        public string north;
    }

    [Serializable]
    public sealed class BreakthroughCameraBoundsDto
    {
        public float minX;
        public float maxX;
        public float minY;
        public float maxY;
        public BreakthroughPoint2Dto defaultFocus;
        public BreakthroughPoint2Dto overviewFocus;
    }

    [Serializable]
    public sealed class BreakthroughNavigationSourceDto
    {
        public string layoutId;
        public string contentHash;
        public string obstaclePolicy;
    }

    [Serializable]
    public sealed class BreakthroughSceneBindingDto
    {
        public string scenePath;
        public string environmentRootPath;
    }

    [Serializable]
    public sealed class BreakthroughZoneDto
    {
        public string id;
        public BreakthroughPoint2Dto center;
        public float radius;
        public string sceneObjectPath;
    }

    [Serializable]
    public sealed class BreakthroughDeploymentZonesDto
    {
        public BreakthroughZoneDto DEPLOY_MAIN;
        public BreakthroughZoneDto DEPLOY_FLANK;

        public BreakthroughZoneDto Find(string id)
        {
            if (string.Equals(id, "DEPLOY_MAIN", StringComparison.Ordinal)) return DEPLOY_MAIN;
            if (string.Equals(id, "DEPLOY_FLANK", StringComparison.Ordinal)) return DEPLOY_FLANK;
            return null;
        }

        public BreakthroughZoneDto[] All()
        {
            return new[] { DEPLOY_MAIN, DEPLOY_FLANK };
        }
    }

    [Serializable]
    public sealed class BreakthroughStructureDto
    {
        public string id;
        public BreakthroughPoint2Dto center;
        public BreakthroughPoint2Dto[] footprint = Array.Empty<BreakthroughPoint2Dto>();
        public BreakthroughPoint2Dto[] attackStations = Array.Empty<BreakthroughPoint2Dto>();
        public string sceneObjectPath;
    }

    [Serializable]
    public sealed class BreakthroughStructuresDto
    {
        public BreakthroughStructureDto TOWER_01;
        public BreakthroughStructureDto CORE_01;

        public BreakthroughStructureDto Find(string id)
        {
            if (string.Equals(id, "TOWER_01", StringComparison.Ordinal)) return TOWER_01;
            if (string.Equals(id, "CORE_01", StringComparison.Ordinal)) return CORE_01;
            return null;
        }

        public BreakthroughStructureDto[] All()
        {
            return new[] { TOWER_01, CORE_01 };
        }
    }

    [Serializable]
    public sealed class BreakthroughDefenderAnchorsDto
    {
        public BreakthroughPoint2Dto GARRISON_FRONT;
        public BreakthroughPoint2Dto GARRISON_CORE;
        public BreakthroughPoint2Dto RESERVE_ANCHOR;
    }

    [Serializable]
    public sealed class BreakthroughApproachesDto
    {
        public BreakthroughPoint2Dto[] MAIN_APPROACH = Array.Empty<BreakthroughPoint2Dto>();
        public BreakthroughPoint2Dto[] FLANK_APPROACH = Array.Empty<BreakthroughPoint2Dto>();
    }

    [Serializable]
    public sealed class BreakthroughObstacleDto
    {
        public string id;
        public BreakthroughPoint2Dto[] points = Array.Empty<BreakthroughPoint2Dto>();
    }

    [Serializable]
    public sealed class BreakthroughMapBindingDefinition
    {
        public int schemaVersion;
        public string modeId;
        public string mapId;
        public string layoutId;
        public string mapLayoutVersion;
        public string contentHash;
        public BreakthroughNavigationSourceDto navigationSource;
        public BreakthroughSceneBindingDto sceneBinding;
        public BreakthroughWorldSizeDto world;
        public BreakthroughCoordinateMappingDto coordinateMapping;
        public BreakthroughCameraBoundsDto cameraBounds;
        public BreakthroughDeploymentZonesDto deploymentZones;
        public BreakthroughStructuresDto structures;
        public BreakthroughDefenderAnchorsDto defenderAnchors;
        public BreakthroughApproachesDto approaches;
        public BreakthroughObstacleDto[] additionalNavigationObstacles = Array.Empty<BreakthroughObstacleDto>();
        public string[] lineOfSightBlockerIds = Array.Empty<string>();
    }

    public readonly struct BreakthroughLayoutHandshake
    {
        public readonly string MapId;
        public readonly string LayoutId;
        public readonly string MapLayoutVersion;
        public readonly string ContentHash;

        public BreakthroughLayoutHandshake(
            string mapId,
            string layoutId,
            string mapLayoutVersion,
            string contentHash)
        {
            MapId = mapId ?? string.Empty;
            LayoutId = layoutId ?? string.Empty;
            MapLayoutVersion = mapLayoutVersion ?? string.Empty;
            ContentHash = contentHash ?? string.Empty;
        }

        public bool IsReady => !string.IsNullOrEmpty(MapId)
            && !string.IsNullOrEmpty(LayoutId)
            && !string.IsNullOrEmpty(MapLayoutVersion)
            && !string.IsNullOrEmpty(ContentHash);

        public static BreakthroughLayoutHandshake NotReady =>
            new BreakthroughLayoutHandshake(string.Empty, string.Empty, string.Empty, string.Empty);
    }
}
