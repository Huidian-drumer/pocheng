let disposeRuntime: (() => void) | null = null;

async function bootstrap(): Promise<void> {
  const query = new URLSearchParams(window.location.search);
  if (query.get('prototype') === 'deployment-zh') {
    const { startDeploymentBattleZhApp } = await import('./deployment-battle-zh/DeploymentBattleZhApp');
    disposeRuntime = startDeploymentBattleZhApp(document.body);
    return;
  }

  const legacyRequested = query.get('legacy') === '1';
  if (legacyRequested) {
    const { startLegacyRuntime } = await import('./legacyMain');
    disposeRuntime = startLegacyRuntime();
    return;
  }

  if (query.get('gate') === 'g1') {
    const { startG1DebugApp } = await import('./g1-debug/G1DebugApp');
    disposeRuntime = startG1DebugApp(document.body);
    return;
  }

  if (query.get('gate') === 'g2') {
    const { startG2DebugApp } = await import('./g2-debug/G2DebugApp');
    disposeRuntime = startG2DebugApp(document.body);
    return;
  }

  if (query.get('gate') === 'g3') {
    const { startG3DebugApp } = await import('./g3-debug/G3DebugApp');
    disposeRuntime = startG3DebugApp(document.body);
    return;
  }

  const { startG4PlaytestApp } = await import('./g4-playtest/G4PlaytestApp');
  const timingProfile = import.meta.env.MODE === 'g4-dev-fast'
    ? 'DEV_FAST_MATCH'
    : import.meta.env.MODE === 'g4-legacy'
      ? 'LEGACY_REFERENCE'
      : 'PLAYABILITY_TIMING_CANDIDATE_A';
  disposeRuntime = startG4PlaytestApp(document.body, {
    // Build composition is the only timing selector. Query/localStorage cannot alter a product record.
    timingProfile,
  });
}

void bootstrap();

if (import.meta.hot) import.meta.hot.dispose(() => disposeRuntime?.());
