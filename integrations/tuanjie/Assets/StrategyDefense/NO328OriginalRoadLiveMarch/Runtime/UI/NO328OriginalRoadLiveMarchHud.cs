using System;
using System.Linq;
using StrategyDefense.SideAssault;
using UnityEngine;
using UnityEngine.UI;

namespace StrategyDefense.NO328OriginalRoadLiveMarch
{
    /// <summary>
    /// Minimal Chinese player surface for the road live-march proof.  It exposes
    /// only troop, public route, sortie and restart.  BLUE/YELLOW contract route
    /// identifiers remain internal and are never presented as factions.
    /// </summary>
    public sealed class NO328OriginalRoadLiveMarchHud : MonoBehaviour
    {
        [Header("Status")]
        public Text titleText;
        public Text objectiveText;
        public Text phaseText;
        public Text clockText;
        public Text selectionText;

        [Header("Troop buttons")]
        public Button infantryButton;
        public Button spearmanButton;
        public Button archerButton;
        public Button shieldButton;

        [Header("Route and sortie")]
        public Button mainRouteButton;
        public Button flankRouteButton;
        public Button sortieButton;
        public Button rallyButton;
        public Button restartButton;

        [Header("Feedback")]
        public Text messageText;
        public GameObject resultPanel;
        public Text resultText;

        public Action<string> OnRoleSelected;
        public Action<string> OnRouteSelected;
        public Action OnSortie;
        public Action OnRally;
        public Action OnRestart;

        private const string MainRouteId = "MAIN";
        private const string FlankRouteId = "FLANK";
        private static readonly Color SelectedColor = new Color(0.08f, 0.62f, 0.9f, 1f);
        private static readonly Color NormalColor = new Color(0.075f, 0.15f, 0.22f, 0.98f);

        private string selectedRole = string.Empty;
        private string selectedRoute = string.Empty;
        private string latestStatusText = string.Empty;
        private float messageUntil;

        public bool SnapshotAppliedAndConnected { get; private set; }
        public bool HasUsableSelectionControls => infantryButton != null && infantryButton.interactable
            && mainRouteButton != null && mainRouteButton.interactable
            && flankRouteButton != null && flankRouteButton.interactable
            && restartButton != null && restartButton.interactable;
        public string VisiblePhaseText => phaseText != null ? phaseText.text : string.Empty;
        public bool IsHudActiveAndVisible
        {
            get
            {
                Canvas canvas = GetComponent<Canvas>();
                return isActiveAndEnabled && gameObject.activeInHierarchy
                    && canvas != null && canvas.isActiveAndEnabled && canvas.gameObject.activeInHierarchy
                    && phaseText != null && phaseText.isActiveAndEnabled
                    && phaseText.gameObject.activeInHierarchy;
            }
        }
        public bool HasReadyPhaseText
        {
            get
            {
                string value = VisiblePhaseText != null ? VisiblePhaseText.Trim() : string.Empty;
                return !string.IsNullOrEmpty(value)
                    && !string.Equals(value, "正在连接战斗", StringComparison.Ordinal)
                    && !string.Equals(value, "等待战局", StringComparison.Ordinal);
            }
        }
        public bool IsReadyForPointerInput => SnapshotAppliedAndConnected
            && HasUsableSelectionControls && IsHudActiveAndVisible && HasReadyPhaseText;

        private void Awake()
        {
            Bind(infantryButton, () => OnRoleSelected?.Invoke("infantry"));
            Bind(spearmanButton, () => OnRoleSelected?.Invoke("spearman"));
            Bind(archerButton, () => OnRoleSelected?.Invoke("archer"));
            Bind(shieldButton, () => OnRoleSelected?.Invoke("shield"));
            Bind(mainRouteButton, () => OnRouteSelected?.Invoke(MainRouteId));
            Bind(flankRouteButton, () => OnRouteSelected?.Invoke(FlankRouteId));
            Bind(sortieButton, () => OnSortie?.Invoke());
            Bind(rallyButton, () => OnRally?.Invoke());
            Bind(restartButton, () => OnRestart?.Invoke());
            if (resultPanel != null) resultPanel.SetActive(false);
        }

        private void Update()
        {
            if (messageText == null || messageUntil <= 0f || Time.unscaledTime < messageUntil) return;
            messageUntil = 0f;
            messageText.text = latestStatusText;
        }

        public void ApplySnapshot(
            SideAssaultGameplaySnapshotDto snapshot,
            bool connected,
            string transportStatus = null)
        {
            if (snapshot == null)
            {
                SnapshotAppliedAndConnected = false;
                if (titleText != null) titleText.text = "No328 当前试玩版";
                if (objectiveText != null) objectiveText.text = "从基地出战，沿原道路突破守军并摧毁敌方核心";
                if (phaseText != null) phaseText.text = connected ? "等待战局" : "正在连接战斗";
                if (clockText != null) clockText.text = "00:00";
                if (selectionText != null) selectionText.text = "兵种：未选择　路线：未选择";
                SetInteractive(false, Array.Empty<SideAssaultRosterEntryDto>());
                if (!string.IsNullOrWhiteSpace(transportStatus)) ShowMessage(transportStatus, 2f);
                return;
            }

            selectedRole = snapshot.StableRole ?? string.Empty;
            selectedRoute = snapshot.StableRoute ?? string.Empty;
            SideAssaultRosterEntryDto[] roster = snapshot.remainingDeploymentRoster != null
                && snapshot.remainingDeploymentRoster.Length > 0
                    ? snapshot.remainingDeploymentRoster
                    : snapshot.reserveRoster ?? Array.Empty<SideAssaultRosterEntryDto>();

            if (titleText != null) titleText.text = "No328 当前试玩版";
            if (objectiveText != null)
                objectiveText.text = string.IsNullOrWhiteSpace(snapshot.objectiveText)
                    ? "从基地出战，沿原道路突破守军并摧毁敌方核心"
                    : snapshot.objectiveText;
            if (phaseText != null)
                phaseText.text = PhaseChinese(snapshot.phase) + (connected ? string.Empty : " · 离线");
            if (clockText != null) clockText.text = FormatClock(snapshot.StableClock);
            if (selectionText != null)
                selectionText.text = "兵种：" + RoleChinese(selectedRole)
                    + "　路线：" + RouteChinese(selectedRoute);

            SetSelected(infantryButton, RoleEquals("infantry"));
            SetSelected(spearmanButton, RoleEquals("spearman"));
            SetSelected(archerButton, RoleEquals("archer"));
            SetSelected(shieldButton, RoleEquals("shield"));
            SetSelected(mainRouteButton, RouteEquals(MainRouteId));
            SetSelected(flankRouteButton, RouteEquals(FlankRouteId));

            bool canSortie = HasRole(roster, selectedRole)
                && (RouteEquals(MainRouteId) || RouteEquals(FlankRouteId));
            bool ended = snapshot.result != null || string.Equals(snapshot.phase, "RESULT", StringComparison.OrdinalIgnoreCase);
            SetInteractive(connected && !ended, roster, canSortie);
            if (rallyButton != null)
                rallyButton.interactable = connected && !ended && snapshot.commandState != null
                    && snapshot.commandState.rallyRemaining > 0 && snapshot.isDeployed;
            if (resultPanel != null) resultPanel.SetActive(ended);
            if (resultText != null && ended)
            {
                bool won = string.Equals(snapshot.StableWinner, "BLUE", StringComparison.OrdinalIgnoreCase);
                resultText.text = won ? "进攻成功\n敌方核心已摧毁" : "本场进攻结束\n可点击重新开始";
            }
            SnapshotAppliedAndConnected = connected;
            latestStatusText = snapshot.statusText ?? string.Empty;
            ShowStatusUnlessTransientMessageIsActive();
        }

        public void ShowMessage(string value, float seconds = 2.5f)
        {
            if (messageText == null || string.IsNullOrWhiteSpace(value)) return;
            messageText.text = value;
            messageUntil = Time.unscaledTime + Mathf.Max(0.2f, seconds);
        }

        private void ShowStatusUnlessTransientMessageIsActive()
        {
            if (messageText == null || Time.unscaledTime < messageUntil) return;
            messageUntil = 0f;
            messageText.text = latestStatusText;
        }

        private void SetInteractive(
            bool connected,
            SideAssaultRosterEntryDto[] roster,
            bool canSortie = false)
        {
            if (infantryButton != null) infantryButton.interactable = connected && HasRole(roster, "infantry");
            if (spearmanButton != null) spearmanButton.interactable = connected && HasRole(roster, "spearman");
            if (archerButton != null) archerButton.interactable = connected && HasRole(roster, "archer");
            if (shieldButton != null) shieldButton.interactable = connected && HasRole(roster, "shield");
            if (mainRouteButton != null) mainRouteButton.interactable = connected;
            if (flankRouteButton != null) flankRouteButton.interactable = connected;
            if (sortieButton != null) sortieButton.interactable = connected && canSortie;
            if (rallyButton != null) rallyButton.interactable = false;
            if (restartButton != null) restartButton.interactable = connected;
        }

        private static bool HasRole(SideAssaultRosterEntryDto[] roster, string role)
        {
            return roster != null && !string.IsNullOrEmpty(role)
                && roster.Any(entry => entry != null
                    && string.Equals(entry.StableRole, role, StringComparison.OrdinalIgnoreCase));
        }

        private bool RoleEquals(string role)
        {
            return string.Equals(selectedRole, role, StringComparison.OrdinalIgnoreCase);
        }

        private bool RouteEquals(string route)
        {
            return string.Equals(selectedRoute, route, StringComparison.OrdinalIgnoreCase);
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
            if (string.Equals(route, MainRouteId, StringComparison.OrdinalIgnoreCase)) return "主路";
            if (string.Equals(route, FlankRouteId, StringComparison.OrdinalIgnoreCase)) return "侧路";
            return "未选择";
        }

        private static string PhaseChinese(string phase)
        {
            switch ((phase ?? string.Empty).ToUpperInvariant())
            {
                case "PREPARATION": return "整备";
                case "COMBAT": return "行军中";
                case "RESULT": return "结果";
                default: return "整备";
            }
        }

        private static string FormatClock(float seconds)
        {
            int total = Mathf.Max(0, Mathf.FloorToInt(seconds));
            return (total / 60).ToString("00") + ":" + (total % 60).ToString("00");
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
    }
}
