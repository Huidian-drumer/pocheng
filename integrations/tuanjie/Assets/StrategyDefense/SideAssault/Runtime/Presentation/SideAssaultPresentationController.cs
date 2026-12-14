using System;
using System.Collections.Generic;
using StrategyDefense.NO328;
using StrategyDefense.ToonyPeopleProduction;
using UnityEngine;

namespace StrategyDefense.SideAssault
{
    public static class SideAssaultMapProjection
    {
        public static readonly Vector3 WorldOrigin = new Vector3(-88.13f, 0f, 28f);
        public const float WorldUnitsPerGameplayUnit = 0.1f;

        public static Vector3 GameplayToPlanar(float x, float y)
        {
            return WorldOrigin + new Vector3(x * WorldUnitsPerGameplayUnit, 0f,
                -y * WorldUnitsPerGameplayUnit);
        }

        public static Vector3 GameplayToWorld(
            float x,
            float y,
            NO328GroundSurfaceRaycaster ground,
            float heightOffset = 0.04f)
        {
            Vector3 world = GameplayToPlanar(x, y);
            if (ground != null && ground.TrySampleHeight(world, out float height, out _)) world.y = height;
            world.y += heightOffset;
            return world;
        }
    }

    public sealed class SideAssaultStructureAnchor : MonoBehaviour
    {
        public string structureId;
        public Transform healthFill;
        public TextMesh statusLabel;

        private Vector3 fullHealthScale;
        private Vector3 restingScale;
        private Coroutine pulseCoroutine;

        private void Awake()
        {
            if (healthFill != null) fullHealthScale = healthFill.localScale;
            restingScale = transform.localScale;
        }

        public void Apply(float hp, float maxHp, string status)
        {
            float ratio = maxHp > 0f ? Mathf.Clamp01(hp / maxHp) : 1f;
            if (healthFill != null)
            {
                if (fullHealthScale == Vector3.zero) fullHealthScale = healthFill.localScale;
                healthFill.localScale = new Vector3(fullHealthScale.x * ratio,
                    fullHealthScale.y, fullHealthScale.z);
                healthFill.localPosition = new Vector3(
                    -(fullHealthScale.x - fullHealthScale.x * ratio) * 0.5f,
                    healthFill.localPosition.y,
                    healthFill.localPosition.z);
            }
            if (statusLabel != null)
            {
                string health = maxHp > 0f ? Mathf.CeilToInt(hp) + "/" + Mathf.CeilToInt(maxHp) : string.Empty;
                string localized = StatusChinese(status);
                statusLabel.text = string.IsNullOrEmpty(localized) ? health : localized + " " + health;
            }
        }

        public void TriggerHit()
        {
            if (pulseCoroutine != null) StopCoroutine(pulseCoroutine);
            pulseCoroutine = StartCoroutine(Pulse(new Color(1f, 0.4f, 0.15f, 1f), false));
        }

        public void TriggerDestroyed()
        {
            if (pulseCoroutine != null) StopCoroutine(pulseCoroutine);
            pulseCoroutine = StartCoroutine(Pulse(new Color(0.35f, 0.35f, 0.35f, 1f), true));
            if (statusLabel != null) statusLabel.text = "已摧毁";
        }

        private System.Collections.IEnumerator Pulse(Color color, bool destroyed)
        {
            float end = Time.unscaledTime + (destroyed ? 0.8f : 0.28f);
            while (Time.unscaledTime < end)
            {
                float wave = Mathf.Sin((end - Time.unscaledTime) * 28f) * 0.04f;
                transform.localScale = restingScale * (1f + wave);
                yield return null;
            }
            transform.localScale = restingScale;
            pulseCoroutine = null;
        }

        private static string StatusChinese(string status)
        {
            switch ((status ?? string.Empty).ToUpperInvariant())
            {
                case "ACTIVE": return "完好";
                case "DAMAGED": return "受损";
                case "DESTROYED": return "已摧毁";
                case "DISABLED": return "已失效";
                case "UNDER_ATTACK": return "遭受攻击";
                default: return string.Empty;
            }
        }
    }

    /// <summary>
    /// Renders authoritative side-assault snapshots only.  Simulation, routing,
    /// targeting and command acceptance remain owned by the TypeScript sidecar.
    /// </summary>
    public sealed class SideAssaultPresentationController : MonoBehaviour
    {
        private sealed class UnitVisual
        {
            public string id;
            public string squadId;
            public string matchId;
            public GameObject root;
            public UnitPresentation presentation;
            public Vector3 targetPosition;
            public Quaternion targetRotation;
            public string animationIntent = string.Empty;
            public bool alive = true;
            public long lastSequence;
            public float deathUntil;
        }

        public NO328GroundSurfaceRaycaster groundSurface;
        public Transform unitRoot;
        public GameObject infantryPrefab;
        public GameObject spearmanPrefab;
        public GameObject archerPrefab;
        public GameObject shieldPrefab;
        public SideAssaultStructureAnchor blueCamp;
        public SideAssaultStructureAnchor redCore;
        public SideAssaultStructureAnchor cannonTower;
        [Min(1f)] public float interpolationSpeed = 9f;

        private readonly Dictionary<string, UnitVisual> visuals =
            new Dictionary<string, UnitVisual>(StringComparer.Ordinal);
        private readonly Dictionary<string, GameObject> projectiles =
            new Dictionary<string, GameObject>(StringComparer.Ordinal);
        private string currentMatchId = string.Empty;

        private void Awake()
        {
            if (groundSurface == null) groundSurface = GetComponent<NO328GroundSurfaceRaycaster>();
            if (unitRoot == null)
            {
                var root = new GameObject("Side Assault Runtime Units");
                root.transform.SetParent(transform, false);
                unitRoot = root.transform;
            }
        }

        private void Update()
        {
            float blend = 1f - Mathf.Exp(-Mathf.Max(1f, interpolationSpeed) * Time.unscaledDeltaTime);
            foreach (UnitVisual visual in visuals.Values)
            {
                if (visual.root == null) continue;
                if (!visual.alive && Time.unscaledTime >= visual.deathUntil)
                {
                    visual.root.SetActive(false);
                    continue;
                }
                visual.root.transform.position = Vector3.Lerp(
                    visual.root.transform.position, visual.targetPosition, blend);
                visual.root.transform.rotation = Quaternion.Slerp(
                    visual.root.transform.rotation, visual.targetRotation, blend);
            }
        }

        public void ApplySnapshot(SideAssaultGameplaySnapshotDto snapshot)
        {
            if (snapshot == null) return;
            if (!string.Equals(currentMatchId, snapshot.matchId, StringComparison.Ordinal))
                ResetForMatch(snapshot.matchId);

            long sequence = snapshot.StableSequence;
            bool hasMemberUnits = snapshot.units != null && snapshot.units.Length > 0;
            foreach (SideAssaultEntityDto entity in snapshot.entities ?? Array.Empty<SideAssaultEntityDto>())
            {
                // The canonical presentation includes both one aggregate SQUAD entity and
                // its member units. Prefer the real member roster so we never render a
                // fifth, synthetic combatant at the squad centre.
                if (!hasMemberUnits || IsStructure(entity))
                    ApplyEntity(entity, sequence, snapshot.matchId);
            }
            var taskBySquad = new Dictionary<string, SideAssaultTaskDto>(StringComparer.Ordinal);
            foreach (SideAssaultTaskDto task in snapshot.tasks ?? Array.Empty<SideAssaultTaskDto>())
            {
                if (task == null || string.IsNullOrEmpty(task.squadId)
                    || taskBySquad.ContainsKey(task.squadId)) continue;
                taskBySquad.Add(task.squadId, task);
            }
            foreach (SideAssaultLegacyUnitDto unit in snapshot.units ?? Array.Empty<SideAssaultLegacyUnitDto>())
                ApplyLegacyUnit(unit, taskBySquad, sequence, snapshot.matchId);
            foreach (SideAssaultLegacyUnitDto unit in snapshot.visibleEnemyUnits
                         ?? Array.Empty<SideAssaultLegacyUnitDto>())
                ApplyLegacyUnit(unit, taskBySquad, sequence, snapshot.matchId);

            ApplyLegacyStructures(snapshot.structures);
            foreach (UnitVisual visual in visuals.Values)
            {
                if (visual.lastSequence == sequence || visual.root == null) continue;
                if (!visual.alive && Time.unscaledTime < visual.deathUntil) continue;
                visual.root.SetActive(false);
            }
        }

        private void ApplyEntity(
            SideAssaultEntityDto entity,
            long sequence,
            string matchId)
        {
            if (entity == null || string.IsNullOrEmpty(entity.StableId)) return;
            if (IsStructure(entity))
            {
                ApplyStructure(entity.StableId, entity.hp, entity.maxHp,
                    !string.IsNullOrEmpty(entity.status) ? entity.status : entity.state);
                return;
            }
            SideAssaultPoint2Dto point = entity.StablePosition;
            ApplyUnit(entity.StableId, entity.squadId, entity.StableRole, entity.StableTeam, point,
                entity.facing, entity.alive, entity.animationIntent, entity.order,
                entity.state, entity.formationIndex,
                entity.currentTask != null ? entity.currentTask.currentSegmentKind : string.Empty,
                sequence, matchId);
        }

        private void ApplyLegacyUnit(
            SideAssaultLegacyUnitDto unit,
            IReadOnlyDictionary<string, SideAssaultTaskDto> taskBySquad,
            long sequence,
            string matchId)
        {
            if (unit == null || string.IsNullOrEmpty(unit.unitId) || unit.position2D == null) return;
            SideAssaultTaskDto task = null;
            if (!string.IsNullOrEmpty(unit.squadId) && taskBySquad != null)
                taskBySquad.TryGetValue(unit.squadId, out task);
            string segmentKind = task != null && !string.IsNullOrEmpty(task.currentSegmentKind)
                ? task.currentSegmentKind
                : unit.currentSegmentKind;
            ApplyUnit(unit.unitId, unit.squadId, unit.role, unit.faction, unit.position2D,
                unit.facing, unit.alive, unit.animationIntent, unit.order,
                unit.state, unit.formationIndex, segmentKind, sequence, matchId);
        }

        private void ApplyUnit(
            string id,
            string squadId,
            string role,
            string team,
            SideAssaultPoint2Dto point,
            float facing,
            bool alive,
            string animationIntent,
            string order,
            string state,
            int formationIndex,
            string currentSegmentKind,
            long sequence,
            string matchId)
        {
            if (point == null) return;
            Vector3 target = SideAssaultMapProjection.GameplayToWorld(
                point.x, point.y, groundSurface, 0.05f)
                + FormationOffset(formationIndex, facing, currentSegmentKind);
            UnitVisual visual = EnsureUnit(id, squadId, role, team, target, facing, matchId);
            if (visual == null) return;
            bool justDied = visual.alive && !alive;
            visual.alive = alive;
            visual.lastSequence = sequence;
            visual.targetPosition = target;
            visual.targetRotation = Quaternion.Euler(0f, facing, 0f);
            visual.root.SetActive(alive || Time.unscaledTime < visual.deathUntil);
            if (justDied)
            {
                visual.deathUntil = Time.unscaledTime + 2.2f;
                visual.root.SetActive(true);
                visual.presentation.PlayDeath();
                return;
            }

            string intent = animationIntent ?? order ?? state ?? "IDLE";
            if (string.Equals(intent, visual.animationIntent, StringComparison.OrdinalIgnoreCase)) return;
            visual.animationIntent = intent;
            if (intent.IndexOf("ATTACK", StringComparison.OrdinalIgnoreCase) >= 0)
                visual.presentation.PlayAttack();
            else if (intent.IndexOf("MOVE", StringComparison.OrdinalIgnoreCase) >= 0
                     || intent.IndexOf("ADVANCE", StringComparison.OrdinalIgnoreCase) >= 0
                     || intent.IndexOf("RETREAT", StringComparison.OrdinalIgnoreCase) >= 0
                     || intent.IndexOf("TURN", StringComparison.OrdinalIgnoreCase) >= 0)
                visual.presentation.SetMoveSpeed(0.86f);
            else visual.presentation.SetMoveSpeed(0f);
        }

        private UnitVisual EnsureUnit(
            string id,
            string squadId,
            string role,
            string team,
            Vector3 position,
            float facing,
            string matchId)
        {
            if (visuals.TryGetValue(id, out UnitVisual existing))
            {
                if (!string.IsNullOrEmpty(squadId)) existing.squadId = squadId;
                existing.root.SetActive(true);
                return existing;
            }
            GameObject prefab = PrefabForRole(role);
            if (prefab == null) return null;
            GameObject instance = Instantiate(prefab, position,
                Quaternion.Euler(0f, facing, 0f), unitRoot);
            instance.name = "SIDE_ASSAULT_" + id;
            UnitPresentation unit = instance.GetComponent<UnitPresentation>()
                ?? instance.GetComponentInChildren<UnitPresentation>(true);
            if (unit == null)
            {
                Destroy(instance);
                return null;
            }
            unit.SetAutomaticDistanceUpdates(true);
            unit.SetFaction(IsBlue(team) ? FactionVisual.Blue : FactionVisual.Red);
            unit.PlayState(UnitAnimationState.Idle);
            var visual = new UnitVisual
            {
                id = id,
                squadId = squadId,
                matchId = matchId,
                root = instance,
                presentation = unit,
                targetPosition = position,
                targetRotation = instance.transform.rotation,
                alive = true
            };
            visuals.Add(id, visual);
            return visual;
        }

        private void ApplyLegacyStructures(SideAssaultLegacyStructureDto[] structures)
        {
            foreach (SideAssaultLegacyStructureDto structure in structures
                         ?? Array.Empty<SideAssaultLegacyStructureDto>())
            {
                if (structure == null) continue;
                ApplyStructure(structure.structureId, structure.hp, structure.maxHp, structure.status);
            }
        }

        private void ApplyStructure(string id, float hp, float maxHp, string status)
        {
            SideAssaultStructureAnchor target = null;
            string normalized = (id ?? string.Empty).ToUpperInvariant();
            if (normalized.Contains("BLUE") || normalized.Contains("CAMP") || normalized.Contains("BARRACKS_1"))
                target = blueCamp;
            else if (normalized.Contains("TOWER") || normalized.Contains("CANNON") || normalized.Contains("CANON"))
                target = cannonTower;
            else if (normalized.Contains("CORE") || normalized.Contains("RED") || normalized.Contains("BARRACKS_3"))
                target = redCore;
            target?.Apply(hp, maxHp, status);
        }

        public void ApplyEvents(SideAssaultPresentationEventDto[] events)
        {
            foreach (SideAssaultPresentationEventDto evt in events
                         ?? Array.Empty<SideAssaultPresentationEventDto>())
            {
                if (evt == null) continue;
                string kind = (evt.kind ?? string.Empty).ToUpperInvariant();
                if (kind == "ATTACK_STARTED")
                {
                    ApplyToUnitOrSquad(evt.unitId, evt.squadId,
                        visual => visual.presentation.PlayAttack());
                }
                else if (kind == "SQUAD_HIT" || kind == "UNIT_HIT" || kind == "HIT")
                {
                    string squad = !string.IsNullOrEmpty(evt.targetSquadId)
                        ? evt.targetSquadId
                        : evt.squadId;
                    ApplyToUnitOrSquad(evt.targetUnitId, squad,
                        visual => visual.presentation.PlayHit());
                }
                else if (kind == "SQUAD_DIED" || kind == "UNIT_DIED")
                {
                    ApplyToUnitOrSquad(evt.unitId, evt.squadId, visual =>
                    {
                        visual.alive = false;
                        visual.deathUntil = Time.unscaledTime + 2.2f;
                        visual.root.SetActive(true);
                        visual.presentation.PlayDeath();
                    });
                }
                else if (kind == "TOWER_PROJECTILE_LAUNCHED")
                {
                    SpawnTowerProjectile(evt);
                }
                else if (kind == "TOWER_PROJECTILE_HIT")
                {
                    RemoveProjectile(evt.attackId);
                    ApplyToUnitOrSquad(evt.targetUnitId, evt.targetSquadId,
                        visual => visual.presentation.PlayHit());
                }
                else if (kind == "TOWER_PROJECTILE_CANCELLED")
                {
                    RemoveProjectile(evt.attackId);
                }

                if (kind == "STRUCTURE_HIT" || kind == "TOWER_HIT" || kind == "CORE_HIT")
                    StructureFor(evt.structureId)?.TriggerHit();
                else if (kind == "STRUCTURE_DESTROYED" || kind == "TOWER_DESTROYED"
                         || kind == "CORE_DESTROYED")
                    StructureFor(evt.structureId)?.TriggerDestroyed();
            }
        }

        private void ApplyToUnitOrSquad(string unitId, string squadId, Action<UnitVisual> action)
        {
            if (action == null) return;
            if (!string.IsNullOrEmpty(unitId) && visuals.TryGetValue(unitId, out UnitVisual exact))
            {
                action(exact);
                return;
            }
            if (string.IsNullOrEmpty(squadId)) return;
            foreach (UnitVisual visual in visuals.Values)
                if (string.Equals(visual.squadId, squadId, StringComparison.Ordinal)) action(visual);
        }

        private void SpawnTowerProjectile(SideAssaultPresentationEventDto evt)
        {
            string id = !string.IsNullOrEmpty(evt.attackId)
                ? evt.attackId
                : "tower-shot-" + evt.sequence;
            RemoveProjectile(id);
            GameObject sphere = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            sphere.name = "SIDE_ASSAULT_PROJECTILE_" + id;
            sphere.transform.SetParent(transform, true);
            sphere.transform.localScale = Vector3.one * 0.42f;
            Collider collider = sphere.GetComponent<Collider>();
            if (collider != null) Destroy(collider);
            Renderer renderer = sphere.GetComponent<Renderer>();
            Shader shader = Shader.Find("Universal Render Pipeline/Unlit") ?? Shader.Find("Unlit/Color");
            if (shader != null)
            {
                var material = new Material(shader);
                Color color = new Color(1f, 0.55f, 0.08f, 1f);
                if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", color);
                if (material.HasProperty("_Color")) material.SetColor("_Color", color);
                renderer.sharedMaterial = material;
            }
            Vector3 origin = cannonTower != null
                ? cannonTower.transform.position + Vector3.up * 7.2f
                : transform.position + Vector3.up * 5f;
            sphere.transform.position = origin;
            projectiles[id] = sphere;

            Vector3 target = origin + Vector3.left * 8f;
            if (TryFindUnit(evt.targetUnitId, evt.targetSquadId, out UnitVisual visual))
                target = visual.root.transform.position + Vector3.up * 0.9f;
            else if (evt.details != null && evt.details.target != null)
                target = SideAssaultMapProjection.GameplayToWorld(
                    evt.details.target.x, evt.details.target.y, groundSurface, 0.9f);
            StartCoroutine(AnimateProjectile(id, sphere, origin, target));
        }

        private System.Collections.IEnumerator AnimateProjectile(
            string id,
            GameObject projectile,
            Vector3 origin,
            Vector3 target)
        {
            float started = Time.unscaledTime;
            // Authoritative tower projectileFlightTicks=6 at a 0.05s fixed step.
            const float duration = 0.30f;
            while (projectile != null && Time.unscaledTime - started < duration)
            {
                float ratio = Mathf.Clamp01((Time.unscaledTime - started) / duration);
                Vector3 point = Vector3.Lerp(origin, target, ratio);
                point.y += Mathf.Sin(ratio * Mathf.PI) * 2.2f;
                projectile.transform.position = point;
                yield return null;
            }
            RemoveProjectile(id);
        }

        private bool TryFindUnit(string unitId, string squadId, out UnitVisual value)
        {
            if (!string.IsNullOrEmpty(unitId) && visuals.TryGetValue(unitId, out value)) return true;
            foreach (UnitVisual visual in visuals.Values)
            {
                if (!string.IsNullOrEmpty(squadId)
                    && string.Equals(visual.squadId, squadId, StringComparison.Ordinal))
                {
                    value = visual;
                    return true;
                }
            }
            value = null;
            return false;
        }

        private void RemoveProjectile(string id)
        {
            if (string.IsNullOrEmpty(id) || !projectiles.TryGetValue(id, out GameObject value)) return;
            projectiles.Remove(id);
            if (value != null)
            {
                Renderer renderer = value.GetComponent<Renderer>();
                if (renderer != null && renderer.sharedMaterial != null) Destroy(renderer.sharedMaterial);
                Destroy(value);
            }
        }

        private SideAssaultStructureAnchor StructureFor(string id)
        {
            string normalized = (id ?? string.Empty).ToUpperInvariant();
            if (normalized.Contains("TOWER") || normalized.Contains("CANNON") || normalized.Contains("CANON"))
                return cannonTower;
            if (normalized.Contains("CORE") || normalized.Contains("RED")) return redCore;
            if (normalized.Contains("CAMP") || normalized.Contains("BLUE")) return blueCamp;
            return null;
        }

        private void ResetForMatch(string matchId)
        {
            foreach (UnitVisual visual in visuals.Values)
                if (visual.root != null) Destroy(visual.root);
            visuals.Clear();
            foreach (GameObject projectile in projectiles.Values)
                if (projectile != null) Destroy(projectile);
            projectiles.Clear();
            currentMatchId = matchId ?? string.Empty;
        }

        private GameObject PrefabForRole(string role)
        {
            switch ((role ?? string.Empty).ToLowerInvariant())
            {
                case "spearman": return spearmanPrefab != null ? spearmanPrefab : infantryPrefab;
                case "archer": return archerPrefab != null ? archerPrefab : infantryPrefab;
                case "shield": return shieldPrefab != null ? shieldPrefab : infantryPrefab;
                default: return infantryPrefab;
            }
        }

        private static bool IsBlue(string team)
        {
            return (team ?? string.Empty).IndexOf("BLUE", StringComparison.OrdinalIgnoreCase) >= 0
                || (team ?? string.Empty).IndexOf("PLAYER", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static bool IsStructure(SideAssaultEntityDto entity)
        {
            string value = (entity.kind ?? entity.type ?? string.Empty).ToUpperInvariant();
            return value.Contains("STRUCTURE") || value.Contains("TOWER")
                || value.Contains("CORE") || value.Contains("CAMP") || value.Contains("BARRACK");
        }

        private static Vector3 FormationOffset(int index, float facing, string currentSegmentKind = null)
        {
            // The calibrated NO328 bridge deck is deliberately narrow.  During
            // an authoritative BRIDGE segment the visible members therefore use
            // a single-file longitudinal column instead of the ordinary 3x2
            // field formation.  The squad centre still comes from Simulation;
            // this offset is presentation-only and never advances a task.
            if (string.Equals(currentSegmentKind, "BRIDGE", StringComparison.OrdinalIgnoreCase))
            {
                float[] longitudinal = { 0.90f, 0.54f, 0.18f, -0.18f, -0.54f, -0.90f };
                return Quaternion.Euler(0f, facing, 0f)
                    * new Vector3(0f, 0f, longitudinal[Mathf.Abs(index) % longitudinal.Length]);
            }
            Vector3[] offsets =
            {
                new Vector3(-0.34f, 0f, 0.3f),
                new Vector3(0f, 0f, 0.3f),
                new Vector3(0.34f, 0f, 0.3f),
                new Vector3(-0.34f, 0f, -0.28f),
                new Vector3(0f, 0f, -0.28f),
                new Vector3(0.34f, 0f, -0.28f)
            };
            return Quaternion.Euler(0f, facing, 0f) * offsets[Mathf.Abs(index) % offsets.Length];
        }
    }
}
