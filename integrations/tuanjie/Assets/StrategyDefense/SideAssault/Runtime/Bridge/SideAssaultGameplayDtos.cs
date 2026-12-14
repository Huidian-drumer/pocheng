using System;
using UnityEngine;

namespace StrategyDefense.SideAssault
{
    [Serializable]
    public sealed class SideAssaultPoint2Dto
    {
        public float x;
        public float y;
    }

    [Serializable]
    public sealed class SideAssaultRouteDto
    {
        public string id;
        public string routeId;
        public string name;
        public string label;
        public string state;
        public SideAssaultPoint2Dto[] points = Array.Empty<SideAssaultPoint2Dto>();

        public string StableId => !string.IsNullOrEmpty(routeId) ? routeId : id;
    }

    [Serializable]
    public sealed class SideAssaultRosterEntryDto
    {
        public string squadId;
        public string role;
        public string roleId;

        public string StableRole => !string.IsNullOrEmpty(roleId) ? roleId : role;
    }

    [Serializable]
    public sealed class SideAssaultTaskDto
    {
        public string id;
        public string taskId;
        public string squadId;
        public string kind;
        public string task;
        public string command;
        public string state;
        public string status;
        public string route;
        public string routeId;
        public string targetRouteId;
        public string stageId;
        public int stageIndex;
        public string connectorId;
        public int waypointIndex;
        public string targetId;
        public string targetStructureId;
        public string temporaryTargetSquadId;
        public SideAssaultPoint2Dto target;
        public SideAssaultPoint2Dto rallyPoint;
        public SideAssaultPoint2Dto actualPosition;
        public SideAssaultPoint2Dto station;
        public string stationId;
        public string stationFormationLayer;

        // NO328 original-road live-march compatibility.  These are additive
        // presentation fields only; the legacy Side Assault payload remains
        // valid when they are absent.
        public string role;
        public string contractRouteId;
        public int waypointCount;
        public int fullWaypointCount;
        public string currentSegmentId;
        public string currentSegmentKind;
        public string bridgeGroupId;
        public string waitReason;
        public string arrivalSlotId;
        public string terminalSlotId;
        public SideAssaultPoint2Dto terminalPosition;
        public bool reachedGoal;
        public bool reachedContractGoal;

        public string StableArrivalSlotId => !string.IsNullOrEmpty(terminalSlotId)
            ? terminalSlotId
            : arrivalSlotId;
        public bool StableReachedGoal => reachedContractGoal || reachedGoal;
    }

    [Serializable]
    public sealed class SideAssaultCommandStateDto
    {
        // Current side-assault contract.
        public string lastCommand;
        public bool lastAccepted;
        public string lastReason;
        public int rallyRemaining;
        public string[] allowedCommands = Array.Empty<string>();

        // Compatibility with early side-assault and Breakthrough-shaped hosts.
        public string command;
        public string kind;
        public string state;
        public string status;
        public string route;
        public string routeId;
        public string targetId;
        public SideAssaultPoint2Dto point;
    }

    [Serializable]
    public sealed class SideAssaultEntityDto
    {
        public string id;
        public string entityId;
        public string unitId;
        public string squadId;
        public string structureId;
        public string kind;
        public string type;
        public string teamId;
        public string faction;
        public string roleId;
        public string role;
        public SideAssaultPoint2Dto position;
        public SideAssaultPoint2Dto position2D;
        public float x;
        public float y;
        public float facing;
        public bool alive = true;
        public float hp;
        public float maxHp;
        public string state;
        public string status;
        public string order;
        public string animationIntent;
        public string route;
        public string routeId;
        public string selectedRoute;
        public string task;
        public SideAssaultTaskDto currentTask;
        public int formationIndex;

        public string StableId
        {
            get
            {
                if (!string.IsNullOrEmpty(entityId)) return entityId;
                if (!string.IsNullOrEmpty(unitId)) return unitId;
                if (!string.IsNullOrEmpty(structureId)) return structureId;
                return id;
            }
        }

        public string StableRole => !string.IsNullOrEmpty(roleId) ? roleId : role;
        public string StableTeam => !string.IsNullOrEmpty(teamId) ? teamId : faction;
        public string StableRoute
        {
            get
            {
                if (!string.IsNullOrEmpty(routeId)) return routeId;
                if (!string.IsNullOrEmpty(route)) return route;
                return selectedRoute;
            }
        }

        public SideAssaultPoint2Dto StablePosition
        {
            get
            {
                if (position2D != null) return position2D;
                if (position != null) return position;
                return new SideAssaultPoint2Dto { x = x, y = y };
            }
        }
    }

    // These legacy-shaped DTOs intentionally preserve the fields used by the
    // existing NO328 Breakthrough snapshot.  The side-assault host may publish
    // either entities[] or the older units/visibleEnemyUnits/structures arrays.
    [Serializable]
    public sealed class SideAssaultLegacyUnitDto
    {
        public string unitId;
        public string squadId;
        public int formationIndex;
        public string faction;
        public string role;
        public SideAssaultPoint2Dto position2D;
        public float facing;
        public bool alive = true;
        public float hp;
        public float maxHp;
        public string order;
        public string state;
        public string animationIntent;
        public string route;
        public string routeId;
        public string task;
        public string contractRouteId;
        public string currentSegmentId;
        public string currentSegmentKind;
    }

    [Serializable]
    public sealed class SideAssaultLegacyStructureDto
    {
        public string structureId;
        public float hp;
        public float maxHp;
        public string status;
        public SideAssaultPoint2Dto position;
    }

    [Serializable]
    public sealed class SideAssaultResultDto
    {
        public string winnerId;
        public string winner;
        public string reason;
        public float elapsedSeconds;
        public string towerStatus;
        public float coreRemainingHp;
        public int playerSquadLosses;
        public int defenderSquadLosses;
    }

    [Serializable]
    public sealed class SideAssaultGameplaySnapshotDto
    {
        public int protocolVersion;
        public string mode;
        public string modeId;
        public string matchId;
        public long snapshotSequence;
        public long sequence;
        public long tick;
        public float fixedStepSeconds;
        public string mapId;
        public string layoutId;
        public string mapLayoutVersion;
        public string contentHash;
        public string mapHash;
        public string configId;
        public string configVersion;
        public string rulesBuildId;
        public string rulesBuildHash;
        public string bundleId;
        public string bundleHash;
        public string phase;
        public float clockSec;
        public float elapsedSeconds;
        public float remainingSeconds;
        public string statusText;
        public string objectiveText;
        public string playerFaction;
        public string aiFaction;
        public string roleId;
        public string selectedRole;
        public string selectedRoleId;
        public string routeId;
        public string selectedRoute;
        public string selectedRouteId;
        public string currentRoute;
        public string targetRoute;
        public bool sortieStarted;
        public bool isDeployed;
        public string playerUnitId;
        public string winnerId;
        public SideAssaultCommandStateDto commandState;
        public string task;
        public SideAssaultTaskDto currentTask;
        public SideAssaultTaskDto[] tasks = Array.Empty<SideAssaultTaskDto>();
        public SideAssaultRouteDto[] routes = Array.Empty<SideAssaultRouteDto>();
        public SideAssaultRosterEntryDto[] reserveRoster = Array.Empty<SideAssaultRosterEntryDto>();
        public SideAssaultRosterEntryDto[] remainingDeploymentRoster = Array.Empty<SideAssaultRosterEntryDto>();
        public SideAssaultEntityDto[] entities = Array.Empty<SideAssaultEntityDto>();
        public SideAssaultLegacyUnitDto[] units = Array.Empty<SideAssaultLegacyUnitDto>();
        public SideAssaultLegacyUnitDto[] visibleEnemyUnits = Array.Empty<SideAssaultLegacyUnitDto>();
        public SideAssaultLegacyStructureDto[] structures = Array.Empty<SideAssaultLegacyStructureDto>();
        public SideAssaultResultDto result;

        public string StableMode => !string.IsNullOrEmpty(mode) ? mode : modeId;
        public string StableRole
        {
            get
            {
                if (!string.IsNullOrEmpty(selectedRoleId)) return selectedRoleId;
                if (!string.IsNullOrEmpty(selectedRole)) return selectedRole;
                return roleId;
            }
        }

        public string StableRoute
        {
            get
            {
                if (!string.IsNullOrEmpty(selectedRouteId)) return selectedRouteId;
                if (!string.IsNullOrEmpty(selectedRoute)) return selectedRoute;
                return routeId;
            }
        }

        public long StableSequence => snapshotSequence != 0 ? snapshotSequence : sequence;
        public float StableClock => clockSec > 0f ? clockSec : elapsedSeconds;
        public string StableWinner
        {
            get
            {
                if (!string.IsNullOrEmpty(winnerId)) return winnerId;
                if (result == null) return string.Empty;
                return !string.IsNullOrEmpty(result.winnerId) ? result.winnerId : result.winner;
            }
        }
    }

    [Serializable]
    public sealed class SideAssaultSnapshotEnvelopeDto
    {
        public bool ok;
        public SideAssaultBridgeErrorDto error;
        public SideAssaultGameplaySnapshotDto snapshot;
    }

    [Serializable]
    public sealed class SideAssaultActionEnvelopeDto
    {
        public bool ok;
        public bool accepted;
        public string message;
        public string reason;
        public SideAssaultActionResultDto result;
        public SideAssaultBridgeErrorDto error;
        public SideAssaultGameplaySnapshotDto snapshot;
    }

    [Serializable]
    public sealed class SideAssaultActionResultDto
    {
        public bool accepted;
        public string reason;
        public string command;
        public string commandId;
        public string roleId;
        public string routeId;
        public string playerUnitId;
        public string squadId;
        public int acceptedSquadCount;
    }

    [Serializable]
    public sealed class SideAssaultBridgeErrorDto
    {
        public string code;
        public string message;
    }

    [Serializable]
    public sealed class SideAssaultHealthDto
    {
        public bool ok;
        public int protocolVersion;
        public string mode;
        public string modeId;
        public string matchId;
        public int port;
        public string mapId;
        public string layoutId;
        public string mapLayoutVersion;
        public string contentHash;
        public string mapHash;
        public string configId;
        public string configVersion;
        public string rulesBuildId;
        public string rulesBuildHash;
        public string bundleId;
        public string bundleHash;
        public string identityHandshake;
        public SideAssaultBridgeErrorDto error;

        public string StableMode => !string.IsNullOrEmpty(mode) ? mode : modeId;
    }

    [Serializable]
    public sealed class SideAssaultEventDetailsDto
    {
        public string reason;
        public string command;
        public string routeId;
        public string sourceStructureId;
        public string targetSquadId;
        public string targetUnitId;
        public float damage;
        public float hpBefore;
        public float hpAfter;
        public SideAssaultPoint2Dto position;
        public SideAssaultPoint2Dto target;
    }

    [Serializable]
    public sealed class SideAssaultPresentationEventDto
    {
        public long sequence;
        public string matchId;
        public long tick;
        public float timeSeconds;
        public string kind;
        public string attackId;
        public string unitId;
        public string squadId;
        public string targetUnitId;
        public string targetSquadId;
        public string structureId;
        public string sourceStructureId;
        public string routeId;
        public SideAssaultEventDetailsDto details;
    }

    [Serializable]
    public sealed class SideAssaultEventBatchDto
    {
        public string matchId;
        public long afterSequence;
        public long latestSequence;
        public long oldestAvailableSequence;
        public bool hasGap;
        public SideAssaultPresentationEventDto[] events =
            Array.Empty<SideAssaultPresentationEventDto>();
    }

    [Serializable]
    public sealed class SideAssaultEventEnvelopeDto
    {
        public bool ok;
        public SideAssaultBridgeErrorDto error;
        public SideAssaultEventBatchDto eventBatch;
        public SideAssaultEventBatchDto events;
    }

    [Serializable]
    public sealed class SideAssaultRoleCommandDto
    {
        public string role;
        public string roleId;
    }

    [Serializable]
    public sealed class SideAssaultRouteCommandDto
    {
        public string route;
        public string routeId;
    }

    [Serializable]
    public sealed class SideAssaultSortieCommandDto
    {
        public string route;
        public string routeId;
    }

    [Serializable]
    public sealed class SideAssaultCommandDto
    {
        public string command;
        public string kind;
        public string route;
        public string routeId;
        public SideAssaultPoint2Dto point;
    }
}
