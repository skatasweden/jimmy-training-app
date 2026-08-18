// Types the `env` export of `cloudflare:test` with the bindings wrangler.toml + .dev.vars provide
// (worker-configuration.d.ts declares `Env`). Tests read SUPABASE_URL / SUPABASE_SERVICE_KEY here.
declare module 'cloudflare:test' {
  interface ProvidedEnv extends Env {}
}
