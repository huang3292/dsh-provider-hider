/**
 * Provider Hider — plugin entry (Host half).
 *
 * This plugin is intentionally minimal on the host side. All provider
 * visibility toggling is done by the browser half through dsh-our-free-model's
 * existing `/api/our-free-model/providers` save endpoint (setting `enabled`
 * to false hides the provider from the model picker while keeping its apiKey,
 * baseUrl, and models intact).
 *
 * The host half only needs to exist so the bundle loader can mount the client
 * half via the `dsh.client` manifest in package.json.
 */

export const name = 'provider-hider'
export const version = '1.0.0'

export function apply(ctx) {
  // No host-side wiring needed. The client half handles everything via the
  // existing our-free-model API. This apply function exists solely to satisfy
  // the bundle loader contract.
}
