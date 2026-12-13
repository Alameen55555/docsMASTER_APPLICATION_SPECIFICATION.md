import { PublicClientApplication } from "@azure/msal-browser";

const clientId = import.meta.env.VITE_ENTRA_CLIENT_ID as string | undefined;
const tenantId = import.meta.env.VITE_ENTRA_TENANT_ID as string | undefined;
const scopes = clientId ? [`api://${clientId}/access_as_user`] : [];

let msal: PublicClientApplication | null = null;
async function client() {
  if (!clientId || !tenantId) throw new Error("VITE_ENTRA_CLIENT_ID and VITE_ENTRA_TENANT_ID are not configured");
  if (!msal) {
    msal = new PublicClientApplication({
      auth: { clientId, authority: `https://login.microsoftonline.com/${tenantId}`, redirectUri: window.location.origin },
      cache: { cacheLocation: "sessionStorage" },
    });
    await msal.initialize();
  }
  return msal;
}

export async function entraSignIn(): Promise<string> {
  const c = await client();
  const r = await c.loginPopup({ scopes });
  return r.accessToken || (await c.acquireTokenSilent({ scopes, account: r.account })).accessToken;
}

export async function entraToken(): Promise<string | null> {
  const c = await client();
  const account = c.getAllAccounts()[0];
  return account ? (await c.acquireTokenSilent({ scopes, account })).accessToken : null;
}

export async function entraSignOut() {
  const c = await client();
  await c.logoutPopup();
}
