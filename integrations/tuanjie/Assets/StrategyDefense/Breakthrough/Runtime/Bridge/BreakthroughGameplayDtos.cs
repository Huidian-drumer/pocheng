using System;
using UnityEngine;

namespace StrategyDefense.Breakthrough
{
    [Serializable]
    public sealed class BreakthroughCombatTimerDto
    {
        public float elapsedSeconds;
        public float remainingSeconds;
    }

    [Serializable]
    public sealed class BreakthroughPhaseTimerDto
    {
        public string phase;
        public float elapsedSeconds;
        public float remainingSeconds;
        public float totalSeconds;
    }

    [Serializable]
    public sealed class BreakthroughDeploymentZoneStateDto
    {
        public string zoneId;
        public string id;
        public BreakthroughPoint2Dto center;
        public float radius;
        public float legalPlacementRadius;

        public string StableId => !string.IsNullOrEmpty(zoneId) ? zoneId : id;
        public float EffectivePlacementRadius => legalPlacementRadius > 0f
            ? Mathf.Min(radius, legalPlacementRadius)
            : radius;
    }

    [Serializable]
    public sealed class BreakthroughRosterEntryDto
    {
        public string squadId;
        public string role;
    }

    [Serializable]
    public sealed class BreakthroughUnitSnapshotDto
    {
        public string unitId;
        public string squadId;
        public int formationIndex;
        public string faction;
        public string role;
        public BreakthroughPoint2Dto position2D;
        public float facing;
        public bool alive;
        public float hp;
        public float maxHp;
        public string order;
        public string state;
        public string currentObjective;
        public string strategicTarget;
        public bool visible;
        public string animationIntent;
    }

    [Serializable]
    public sealed class BreakthroughStructureSnapshotDto
    {
        public string structureId;
        public float hp;
        public float maxHp;
        public string status;
        public BreakthroughPoint2Dto position;
    }

    [Serializable]
    public sealed class BreakthroughProjectileSnapshotDto
    {
        public string attackId;
        public string sourceStructureId;
        public string targetSquadId;
        public long launchTick;
        public long hitTick;
        public float baseDamage;
        public float resolvedDamage;
    }

    [Serializable]
    public sealed class BreakthroughRallySnapshotDto
    {
        public int remaining;
        public string mode;
        public string selectedStructureId;
        public string[] selectableTargets = Array.Empty<string>();
        public BreakthroughSquadTaskDto[] squadTasks = Array.Empty<BreakthroughSquadTaskDto>();
    }

    [Serializable]
    public sealed class BreakthroughSquadTaskDto
    {
        public string squadId;
        public string structureId;
        public string stationId;
        public BreakthroughPoint2Dto station;
        public bool waitingForStation;
    }

    [Serializable]
    public sealed class BreakthroughResultDto
    {
        public string reason;
        public float elapsedSeconds;
        public string towerStatus;
        public float coreRemainingHp;
        public int playerSquadLosses;
        public int defenderSquadLosses;
    }

    [Serializable]
    public sealed class BreakthroughGameplaySnapshotDto
    {
        public int protocolVersion;
        public string modeId;
        public string matchId;
        public long snapshotSequence;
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
        public BreakthroughCoordinateMappingDto coordinateContract;
        public string phase;
        public float preparationRemainingSeconds;
        public BreakthroughPhaseTimerDto phaseTimer;
        public BreakthroughCombatTimerDto combatTimer;
        public string playerFaction;
        public string aiFaction;
        public BreakthroughDeploymentZoneStateDto[] activeDeploymentZones =
            Array.Empty<BreakthroughDeploymentZoneStateDto>();
        public BreakthroughRosterEntryDto[] remainingDeploymentRoster =
            Array.Empty<BreakthroughRosterEntryDto>();
        public BreakthroughUnitSnapshotDto[] units = Array.Empty<BreakthroughUnitSnapshotDto>();
        public BreakthroughUnitSnapshotDto[] visibleEnemyUnits = Array.Empty<BreakthroughUnitSnapshotDto>();
        public BreakthroughStructureSnapshotDto[] structures = Array.Empty<BreakthroughStructureSnapshotDto>();
        public BreakthroughProjectileSnapshotDto[] pendingProjectiles =
            Array.Empty<BreakthroughProjectileSnapshotDto>();
        public string selectedRole;
        public BreakthroughRallySnapshotDto rally;
        public BreakthroughResultDto result;
    }

    [Serializable]
    public sealed class BreakthroughSnapshotEnvelopeDto
    {
        public bool ok;
        public BreakthroughBridgeErrorDto error;
        public BreakthroughGameplaySnapshotDto snapshot;
    }

    [Serializable]
    public sealed class BreakthroughPresentationEventDto
    {
        public long sequence;
        public string matchId;
        public long tick;
        public float timeSeconds;
        public string kind;
        public string attackId;
        public string unitId;
        public string squadId;
        public string targetSquadId;
        public string structureId;
        public BreakthroughEventDetailsDto details;
    }

    [Serializable]
    public sealed class BreakthroughEventDetailsDto
    {
        public string reason;
        public string commandId;
        public string sourceKind;
        public string source;
        public string role;
        public string zoneId;
        public string strategicTarget;
        public string targetSquadId;
        public string candidateId;
        public string band;
        public BreakthroughPoint2Dto position;
        public string phase;
        public int acceptedSquadCount;
        public long launchTick;
        public long hitTick;
        public float damage;
        public float hpBefore;
        public float hpAfter;
    }

    [Serializable]
    public sealed class BreakthroughEventBatchDto
    {
        public string matchId;
        public long afterSequence;
        public long latestSequence;
        public BreakthroughPresentationEventDto[] events = Array.Empty<BreakthroughPresentationEventDto>();
    }

    [Serializable]
    public sealed class BreakthroughEventEnvelopeDto
    {
        public bool ok;
        public BreakthroughBridgeErrorDto error;
        public BreakthroughEventBatchDto eventBatch;
        public BreakthroughEventBatchDto events;
    }

    [Serializable]
    public sealed class BreakthroughCommandEnvelopeDto
    {
        public bool ok;
        public BreakthroughBridgeErrorDto error;
        public string message;
        public BreakthroughActionResultDto result;
        public BreakthroughGameplaySnapshotDto snapshot;
    }

    [Serializable]
    public sealed class BreakthroughActionResultDto
    {
        public bool accepted;
        public string reason;
        public string commandId;
        public string squadId;
        public int acceptedSquadCount;
    }

    [Serializable]
    public sealed class BreakthroughBridgeErrorDto
    {
        public string code;
        public string message;
    }

    [Serializable]
    public sealed class BreakthroughHealthDto
    {
        public bool ok;
        public int protocolVersion;
        public string modeId;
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
        public string matchId;
        public BreakthroughBridgeErrorDto error;
    }

    [Serializable]
    public sealed class BreakthroughRoleCommandDto
    {
        public string role;
    }

    [Serializable]
    public sealed class BreakthroughDeployCommandDto
    {
        public string zoneId;
        public BreakthroughPoint2Dto position;
        public string commandId;
    }

    [Serializable]
    public sealed class BreakthroughRallyCommandDto
    {
        public string structureId;
    }
}
