using System;

namespace StrategyDefense.G45
{
    [Serializable]
    public sealed class G45PointDto
    {
        public float x;
        public float y;
    }

    [Serializable]
    public sealed class G45CoordinateContractDto
    {
        public string gameplayPlane;
        public string worldPlane;
        public string gameXMapsTo;
        public string gameYMapsTo;
        public string north;
        public G45PointDto gameplayOrigin;
        public G45WorldPoint3Dto worldOrigin;
        public G45WorldPoint3Dto gameXWorldAxis;
        public G45WorldPoint3Dto gameYWorldAxis;
        public float worldUnitsPerGameplayUnit;
        public string mappingAuthority;
        public string sceneScaleAuthority;
        public string facingUnit;
        public string facingZero;
        public string facingPositive;
    }

    [Serializable]
    public sealed class G45WorldPoint3Dto
    {
        public float x;
        public float y;
        public float z;
    }

    [Serializable]
    public sealed class G45CombatTimerDto
    {
        public float elapsedSeconds;
        public float remainingSeconds;
    }

    [Serializable]
    public sealed class G45DeploymentZoneDto
    {
        public string rallyId;
        public string identity;
        public G45PointDto center;
        public float radius;
    }

    [Serializable]
    public sealed class G45RosterEntryDto
    {
        public string squadId;
        public string role;
    }

    [Serializable]
    public sealed class G45UnitDto
    {
        public string unitId;
        public string squadId;
        public int formationIndex;
        public string faction;
        public string role;
        public G45PointDto position2D;
        public float facing;
        public bool alive;
        public float hp;
        public float maxHp;
        public string order;
        public string state;
        public string currentObjective;
        public bool visible;
        public string animationIntent;
    }

    [Serializable]
    public sealed class G45ObjectiveDto
    {
        public string objectiveId;
        public string kind;
        public string owner;
        public float captureProgress;
        public bool contested;
        public string capturingFaction;
        public string status;
        public G45PointDto position2D;
        public float radius;
    }

    [Serializable]
    public sealed class G45CommandPointDto
    {
        public string faction;
        public float current;
        public float maximum;
    }

    [Serializable]
    public sealed class G45RoleAvailabilityDto
    {
        public string role;
        public int remaining;
        public int deployedAlive;
        public int dead;
    }

    [Serializable]
    public sealed class G45DeploymentStateDto
    {
        public string mode;
        public string selectedRole;
        public G45RoleAvailabilityDto[] roleAvailability = Array.Empty<G45RoleAvailabilityDto>();
    }

    [Serializable]
    public sealed class G45SquadTaskDto
    {
        public string squadId;
        public string objectiveId;
    }

    [Serializable]
    public sealed class G45RallyStateDto
    {
        public int remaining;
        public string[] selectableObjectives = Array.Empty<string>();
        public G45SquadTaskDto[] squadTasks = Array.Empty<G45SquadTaskDto>();
    }

    [Serializable]
    public sealed class G45RallyConfigurationDto
    {
        public string primaryRally;
        public string secondaryRally;
    }

    [Serializable]
    public sealed class G45ResultDto
    {
        public string reason;
        public float elapsedCombatTime;
        public float remainingCombatTime;
        public int attackerScore;
        public int defenderScore;
        public int attackerLosses;
        public int defenderLosses;
    }

    [Serializable]
    public sealed class G45GameplaySnapshotDto
    {
        public int protocolVersion;
        public string matchId;
        public long snapshotSequence;
        public long tick;
        public float fixedStepSeconds;
        public string mapId;
        // Canonical MapGameplayDefinition handshake. Legacy G45 snapshots may
        // omit these fields when no map-aware loader is bound.
        public string layoutId;
        public string layoutVersion;
        public string contentHash;
        public G45CoordinateContractDto coordinateContract;
        public string halfPhase;
        public G45CombatTimerDto combatTimer;
        public string playerFaction;
        public string aiFaction;
        public G45RallyConfigurationDto rallyConfiguration;
        public G45DeploymentZoneDto[] activeDeploymentZones = Array.Empty<G45DeploymentZoneDto>();
        public G45RosterEntryDto[] remainingDeploymentRoster = Array.Empty<G45RosterEntryDto>();
        public G45UnitDto[] units = Array.Empty<G45UnitDto>();
        public G45UnitDto[] visibleEnemyUnits = Array.Empty<G45UnitDto>();
        public G45ObjectiveDto[] objectives = Array.Empty<G45ObjectiveDto>();
        public G45ObjectiveDto[] publicObjectiveState = Array.Empty<G45ObjectiveDto>();
        public G45CommandPointDto commandPoints;
        public G45DeploymentStateDto deployment;
        public G45RallyStateDto rally;
        public G45ResultDto result;
    }

    [Serializable]
    public sealed class G45SnapshotEnvelopeDto
    {
        public bool ok;
        public string error;
        public G45GameplaySnapshotDto snapshot;
    }

    [Serializable]
    public sealed class G45PresentationEventDto
    {
        public int protocolVersion;
        public long sequence;
        public string matchId;
        public long tick;
        public float timeSeconds;
        public string kind;
        public string unitId;
        public string squadId;
        public string objectiveId;
    }

    [Serializable]
    public sealed class G45EventBatchDto
    {
        public int protocolVersion;
        public string matchId;
        public long afterSequence;
        public long latestSequence;
        public G45PresentationEventDto[] events = Array.Empty<G45PresentationEventDto>();
    }

    [Serializable]
    public sealed class G45EventEnvelopeDto
    {
        public bool ok;
        public string error;
        public G45EventBatchDto eventBatch;
        public G45EventBatchDto events;
    }

    [Serializable]
    public sealed class G45CommandEnvelopeDto
    {
        public bool ok;
        public string error;
        public string message;
    }

    [Serializable]
    public sealed class G45RoleCommandDto
    {
        public string role;
    }

    [Serializable]
    public sealed class G45DeployCommandDto
    {
        public string rallyId;
        public G45PointDto position;
        public string commandId;
    }

    [Serializable]
    public sealed class G45RallyCommandDto
    {
        public string objectiveId;
    }

    [Serializable]
    public sealed class G45RestartCommandDto
    {
        public string primaryRally;
        public string secondaryRally;
    }
}
