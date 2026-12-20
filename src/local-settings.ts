function deployment(env: NodeJS.ProcessEnv) {
  return env.PUBLIC_HOST || env.ACCESS_TOKEN || env.PILOT_MODE === '1' || env.FIXTURE_LISTEN_ALL === '1' || env.VERCEL === '1';
}

/** Fill only missing settings. Return setup guidance without logging any supplied values. */
export function localSettings(env: NodeJS.ProcessEnv, demo: boolean, read: (file: string) => NodeJS.ProcessEnv): string | undefined {
  if (demo) {
    Object.assign(env, {
      DEALS_MODE: 'fixture', COMPARISON_MODE: 'fixture', COMPARISON_AI: 'off',
      PUBLIC_HOST: '', ACCESS_TOKEN: '', PILOT_MODE: '0', FIXTURE_LISTEN_ALL: '0',
    });
    return;
  }

  const base = read('.env');
  // Hosted servers must never inherit the developer's local keys.
  const local = deployment({ ...base, ...env }) ? {} : read('.local.env');
  if (deployment(local)) {
    throw new Error('Use the shell or .env for deployment settings. Keep .local.env for loopback use only.');
  }
  for (const [name, value] of Object.entries({ ...base, ...local })) {
    if (value !== undefined) env[name] ??= value;
  }
  if (deployment(env)) return;
  if (env.DEALS_MODE === undefined && env.COMPARISON_MODE === 'fixture') env.DEALS_MODE = 'fixture';
  if (env.DEALS_MODE !== undefined && env.DEALS_MODE !== 'live') return; // server validates explicit modes

  const provider = env.COMPARISON_PROVIDER || 'perplexity';
  const key = provider === 'serper' ? 'SERPER_API_KEY' : 'PERPLEXITY_API_KEY';
  const search = env[key]?.trim();
  const deals = env.AXIOMS_API_KEY?.trim();
  if (!env.COMPARISON_MODE && provider !== 'perplexity' && provider !== 'serper') {
    throw new Error('COMPARISON_PROVIDER must be perplexity or serper');
  }
  if (!env.COMPARISON_MODE && search) env.COMPARISON_MODE = 'live';
  if (!deals && !env.DEALS_MODE && (!env.COMPARISON_MODE || env.COMPARISON_MODE === 'off')) {
    const missing = env.COMPARISON_MODE === 'off' ? 'AXIOMS_API_KEY' : `AXIOMS_API_KEY or ${key}`;
    throw new Error(`Set ${missing} in .local.env for live data. For offline Example data, run npm run demo.`);
  }
  env.DEALS_MODE = 'live';
  if (!deals) return 'Store savings and claim checks require AXIOMS_API_KEY. Add it to .local.env to enable them.';
  if (!env.COMPARISON_MODE) return `Live research is off. Add ${key} to .local.env to enable it.`;
}
