using System;
using UnityEngine;
using UnityEngine.UI;

namespace StrategyDefense.SideAssault
{
    public sealed class SideAssaultChineseHud : MonoBehaviour
    {
        [Header("Top status")]
        public Text titleText;
        public Text objectiveText;
        public Text phaseText;
        public Text clockText;
        public Text routeStateText;

        [Header("Role cards")]
        public Button infantryButton;
        public Button spearmanButton;
        public Button archerButton;
        public Button shieldButton;
        public Text infantryText;
        public Text spearmanText;
        public Text archerText;
        public Text shieldText;

        [Header("Route and sortie")]
        public Button startButton;
        public Button mainRouteButton;
        public Button flankRouteButton;
        public Button sortieButton;

        [Header("Battle commands")]
        public Button advanceButton;
        public Button attackTowerButton;
        public Button rallyButton;
        public Button turnButton;
        public Button retreatButton;
        public Button restartButton;
        public Button returnBattleButton;
        public Button overviewButton;

        [Header("Messages")]
        public Text messageText;
        public GameObject resultPanel;
        public Text resultText;

        public Action OnStart;
        public Action<string> OnRoleSelected;
        public Action<string> OnRouteSelected;
        public Action OnSortie;
        public Action<string> OnCommand;
        public Action OnRestart;
        public Action OnReturnBattle;
        public Action OnOverview;

        private float messageUntil;
        private string selectedRole = string.Empty;
        private string selectedRoute = string.Empty;
        private static readonly Color SelectedColor = new Color(0.08f, 0.62f, 0.9f, 1f);
        private static readonly Color NormalColor = new Color(0.075f, 0.15f, 0.22f, 0.98f);

        private void Awake()
        {
            Bind(infantryButton, () => OnRoleSelected?.Invoke("infantry"));
            Bind(spearmanButton, () => OnRoleSelected?.Invoke("spearman"));
            Bind(archerButton, () => OnRoleSelected?.Invoke("archer"));
            Bind(shieldButton, () => OnRoleSelected?.Invoke("shield"));
            Bind(startButton, () => OnStart?.Invoke());
            Bind(mainRouteButton, () => OnRouteSelected?.Invoke("MAIN"));
            Bind(flankRouteButton, () => OnRouteSelected?.Invoke("FLANK"));
            Bind(sortieButton, () => OnSortie?.Invoke());
            Bind(advanceButton, () => OnCommand?.Invoke("ADVANCE"));
            Bind(attackTowerButton, () => OnCommand?.Invoke("ATTACK_TOWER"));
            Bind(rallyButton, () => OnCommand?.Invoke("RALLY"));
            Bind(turnButton, () => OnCommand?.Invoke("TURN"));
            Bind(retreatButton, () => OnCommand?.Invoke("RETREAT"));
            Bind(restartButton, () => OnRestart?.Invoke());
            Bind(returnBattleButton, () => OnReturnBattle?.Invoke());
            Bind(overviewButton, () => OnOverview?.Invoke());
            if (resultPanel != null) resultPanel.SetActive(false);
        }

        private void Update()
        {
            if (messageText != null && messageUntil > 0f && Time.unscaledTime >= messageUntil)
            {
                messageText.text = string.Empty;
                messageUntil = 0f;
            }
        }

        public void ApplySnapshot(
            SideAssaultGameplaySnapshotDto snapshot,
            bool connected,
            string transportStatus = null)
        {
            if (snapshot == null)
            {
                if (phaseText != null) phaseText.text = connected ? "等待战局" : "正在连接战斗核心";
                if (routeStateText != null) routeStateText.text = "角色：未选择　路线：未选择";
                SetInteractive(false, null, false, connected, false,
                    Array.Empty<SideAssaultRosterEntryDto>());
                if (!string.IsNullOrEmpty(transportStatus)) ShowMessage(transportStatus, 2f);
                return;
            }

            selectedRole = snapshot.StableRole ?? string.Empty;
            selectedRoute = snapshot.StableRoute ?? string.Empty;
            string phase = snapshot.phase ?? "READY";
            bool ended = IsEnded(phase) || !string.IsNullOrEmpty(snapshot.StableWinner);
            SideAssaultRosterEntryDto[] remainingRoster = snapshot.remainingDeploymentRoster != null
                && snapshot.remainingDeploymentRoster.Length > 0
                    ? snapshot.remainingDeploymentRoster
                    : snapshot.reserveRoster ?? Array.Empty<SideAssaultRosterEntryDto>();
            bool selectedRoleAvailable = HasRole(remainingRoster, selectedRole);
            bool canStart = string.Equals(phase, "READY", StringComparison.OrdinalIgnoreCase)
                || string.Equals(phase, "IDLE", StringComparison.OrdinalIgnoreCase)
                || string.Equals(phase, "PREPARATION", StringComparison.OrdinalIgnoreCase);

            if (titleText != null) titleText.text = "破城推进";
            if (objectiveText != null)
                objectiveText.text = string.IsNullOrEmpty(snapshot.objectiveText)
                    ? "突破防线，摧毁敌方核心"
                    : snapshot.objectiveText;
            if (phaseText != null)
                phaseText.text = PhaseChinese(phase) + (connected ? string.Empty : " · 离线");
            if (clockText != null)
                clockText.text = FormatClock(snapshot.StableClock);
            if (routeStateText != null)
            {
                string role = RoleChinese(selectedRole);
                string route = RouteChinese(selectedRoute);
                string command = CommandChinese(snapshot.commandState);
                routeStateText.text = "角色：" + role + "　路线：" + route
                    + (string.IsNullOrEmpty(command) ? string.Empty : "　命令：" + command);
            }

            SetSelected(infantryButton, RoleEquals("infantry"));
            SetSelected(spearmanButton, RoleEquals("spearman"));
            SetSelected(archerButton, RoleEquals("archer"));
            SetSelected(shieldButton, RoleEquals("shield"));
            SetSelected(mainRouteButton, RouteEquals("MAIN"));
            SetSelected(flankRouteButton, RouteEquals("FLANK"));
            SetInteractive(connected && !ended, snapshot.commandState, selectedRoleAvailable
                && !string.IsNullOrEmpty(selectedRoute), connected, canStart, remainingRoster);

            if (!string.IsNullOrEmpty(snapshot.statusText)) ShowMessage(snapshot.statusText, 1.2f);
            if (resultPanel != null) resultPanel.SetActive(ended);
            if (resultText != null && ended)
            {
                string winner = snapshot.StableWinner;
                bool blueWon = winner.IndexOf("BLUE", StringComparison.OrdinalIgnoreCase) >= 0
                    || winner.IndexOf("PLAYER", StringComparison.OrdinalIgnoreCase) >= 0;
                resultText.text = blueWon
                    ? "奇袭成功\n敌方核心已经失守"
                    : "战斗结束\n整队后重新发起奇袭";
            }
        }

        public void ShowMessage(string value, float seconds = 2.5f)
        {
            if (messageText == null || string.IsNullOrEmpty(value)) return;
            messageText.text = value;
            messageUntil = Time.unscaledTime + Mathf.Max(0.2f, seconds);
        }

        private void SetInteractive(
            bool active,
            SideAssaultCommandStateDto commandState,
            bool readyToSortie,
            bool connected,
            bool canStart,
            SideAssaultRosterEntryDto[] remainingRoster)
        {
            if (startButton != null) startButton.interactable = active && canStart;
            SetRoleButtons(active, remainingRoster);
            if (mainRouteButton != null) mainRouteButton.interactable = active;
            if (flankRouteButton != null) flankRouteButton.interactable = active;
            if (sortieButton != null) sortieButton.interactable = active && readyToSortie;
            if (advanceButton != null)
                advanceButton.interactable = active && CommandAllowed(commandState, "ADVANCE");
            if (attackTowerButton != null)
                attackTowerButton.interactable = active && CommandAllowed(commandState, "ATTACK_TOWER");
            if (rallyButton != null)
                rallyButton.interactable = active && CommandAllowed(commandState, "RALLY");
            if (turnButton != null)
                turnButton.interactable = active && CommandAllowed(commandState, "TURN");
            if (retreatButton != null)
                retreatButton.interactable = active && CommandAllowed(commandState, "RETREAT");
            if (restartButton != null) restartButton.interactable = connected;
            if (returnBattleButton != null) returnBattleButton.interactable = true;
            if (overviewButton != null) overviewButton.interactable = true;
        }

        private void SetRoleButtons(bool active, SideAssaultRosterEntryDto[] remainingRoster)
        {
            if (infantryButton != null) infantryButton.interactable = active && HasRole(remainingRoster, "infantry");
            if (spearmanButton != null) spearmanButton.interactable = active && HasRole(remainingRoster, "spearman");
            if (archerButton != null) archerButton.interactable = active && HasRole(remainingRoster, "archer");
            if (shieldButton != null) shieldButton.interactable = active && HasRole(remainingRoster, "shield");
        }

        private static bool HasRole(SideAssaultRosterEntryDto[] roster, string role)
        {
            if (roster == null || string.IsNullOrEmpty(role)) return false;
            foreach (SideAssaultRosterEntryDto entry in roster)
            {
                if (entry != null && string.Equals(entry.StableRole, role,
                        StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static bool CommandAllowed(SideAssaultCommandStateDto state, string command)
        {
            if (state == null || state.allowedCommands == null) return false;
            foreach (string allowed in state.allowedCommands)
            {
                if (string.Equals(allowed, command, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private bool RoleEquals(string value)
        {
            return string.Equals(selectedRole, value, StringComparison.OrdinalIgnoreCase);
        }

        private bool RouteEquals(string value)
        {
            if (string.Equals(selectedRoute, value, StringComparison.OrdinalIgnoreCase)) return true;
            if (value == "MAIN")
                return selectedRoute.IndexOf("MAIN", StringComparison.OrdinalIgnoreCase) >= 0
                    || selectedRoute.IndexOf("主", StringComparison.Ordinal) >= 0;
            return selectedRoute.IndexOf("FLANK", StringComparison.OrdinalIgnoreCase) >= 0
                || selectedRoute.IndexOf("SIDE", StringComparison.OrdinalIgnoreCase) >= 0
                || selectedRoute.IndexOf("侧", StringComparison.Ordinal) >= 0;
        }

        private static void Bind(Button button, UnityEngine.Events.UnityAction action)
        {
            if (button != null && action != null) button.onClick.AddListener(action);
        }

        private static void SetSelected(Button button, bool selected)
        {
            if (button == null) return;
            Image image = button.GetComponent<Image>();
            if (image != null) image.color = selected ? SelectedColor : NormalColor;
            ColorBlock colors = button.colors;
            colors.normalColor = selected ? SelectedColor : NormalColor;
            colors.selectedColor = SelectedColor;
            button.colors = colors;
        }

        private static bool IsEnded(string phase)
        {
            return string.Equals(phase, "RESULT", StringComparison.OrdinalIgnoreCase)
                || string.Equals(phase, "ENDED", StringComparison.OrdinalIgnoreCase)
                || string.Equals(phase, "VICTORY", StringComparison.OrdinalIgnoreCase)
                || string.Equals(phase, "DEFEAT", StringComparison.OrdinalIgnoreCase);
        }

        private static string PhaseChinese(string phase)
        {
            switch ((phase ?? string.Empty).ToUpperInvariant())
            {
                case "READY": return "整备";
                case "PREPARATION": return "准备";
                case "ROLE_SELECTION": return "选择角色";
                case "ROUTE_SELECTION": return "选择路线";
                case "SORTIE": return "出战";
                case "COMBAT": return "交战中";
                case "RESULT":
                case "ENDED": return "战斗结束";
                default: return string.IsNullOrEmpty(phase) ? "整备" : phase;
            }
        }

        private static string RoleChinese(string role)
        {
            switch ((role ?? string.Empty).ToLowerInvariant())
            {
                case "infantry": return "步兵";
                case "spearman": return "长枪兵";
                case "archer": return "弓兵";
                case "shield": return "盾兵";
                default: return "未选择";
            }
        }

        private static string RouteChinese(string route)
        {
            if (string.IsNullOrEmpty(route)) return "未选择";
            if (route.IndexOf("MAIN", StringComparison.OrdinalIgnoreCase) >= 0
                || route.IndexOf("主", StringComparison.Ordinal) >= 0) return "主路";
            if (route.IndexOf("FLANK", StringComparison.OrdinalIgnoreCase) >= 0
                || route.IndexOf("SIDE", StringComparison.OrdinalIgnoreCase) >= 0
                || route.IndexOf("侧", StringComparison.Ordinal) >= 0) return "侧路";
            return route;
        }

        private static string CommandChinese(SideAssaultCommandStateDto command)
        {
            if (command == null) return string.Empty;
            string value = !string.IsNullOrEmpty(command.lastCommand)
                ? command.lastCommand
                : (!string.IsNullOrEmpty(command.command) ? command.command : command.kind);
            switch ((value ?? string.Empty).ToUpperInvariant())
            {
                case "ADVANCE": return "进攻";
                case "ATTACK_TOWER": return "攻塔";
                case "RALLY": return "集结";
                case "TURN": return "转向";
                case "RETREAT": return "撤回";
                default: return value;
            }
        }

        private static string FormatClock(float seconds)
        {
            int total = Mathf.Max(0, Mathf.FloorToInt(seconds));
            return (total / 60).ToString("00") + ":" + (total % 60).ToString("00");
        }
    }
}
