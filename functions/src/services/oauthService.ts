export async function exchangeAuthCode(
  authCode: string,
  clientId: string,
  clientSecret: string
): Promise<string> {
  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    code: authCode,
    client_id: clientId,
    client_secret: clientSecret,
  });

  const response = await fetch('https://api.box.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Box OAuth token exchange failed (${response.status}): ${errorText}`);
  }

  const data = await response.json() as { access_token: string };
  if (!data.access_token) {
    throw new Error('Box OAuth response missing access_token');
  }
  return data.access_token;
}
