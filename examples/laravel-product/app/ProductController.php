<?php
declare(strict_types=1);

namespace App;

use Illuminate\Http\Request;
use Imbria\Client\ImbriaClient;
use RuntimeException;
use Throwable;

final class ProductController
{
    public function __construct(private readonly ProductConfig $settings, private readonly LocalUsers $users) {}

    private function sdk(): ImbriaClient
    {
        return new ImbriaClient($this->settings->issuer, $this->settings->clientId, $this->settings->secret);
    }

    public function login(Request $request)
    {
        try {
            $oidc = new ProductOidc($this->settings);
            $oidc->run([]);
            $request->session()->put('oidc_transaction', [
                'expiresAt'=>time()+180, 'state'=>$oidc->transaction(),
            ]);
            return redirect()->away($oidc->authorizationUrl())->header('Cache-Control', 'no-store');
        } catch (Throwable) {
            // Avoid exposing codes, secrets or provider errors in output/logs.
            return response()->json(['error'=>'login_unavailable'], 503)->header('Cache-Control','no-store');
        }
    }

    public function callback(Request $request)
    {
        // Laravel file-session locking serializes consumers. Consume even on failure.
        $tx = $request->session()->pull('oidc_transaction');
        $state = $request->query('state');
        $code = $request->query('code');
        $stored = $tx['state']['openid_connect_state']??null;
        $valid = is_array($tx) && ($tx['expiresAt']??0)>time() &&
            is_string($stored) && $stored !== '' && is_string($state) &&
            hash_equals($stored, $state) && is_string($code) && $code !== '' &&
            strlen($code)<=4096 && is_string($tx['state']['openid_connect_nonce']??null) &&
            is_string($tx['state']['openid_connect_code_verifier']??null);
        if (!$valid) return response()->json(['error'=>'invalid_login_transaction'],400)->header('Cache-Control','no-store');
        try {
            $oidc = new ProductOidc($this->settings, $tx['state']);
            if (!$oidc->run(['state'=>$state,'code'=>$code])) throw new RuntimeException('Invalid OIDC callback');
            $claims = $oidc->getVerifiedClaims();
            $access = $oidc->getAccessToken();
            if (!is_string($access) || $access === '' || !is_object($claims) ||
                !is_string($claims->sub??null) || !is_int($claims->exp??null) || $claims->exp<=time()) {
                throw new RuntimeException('Incomplete OIDC login');
            }
            $profile = $this->sdk()->productContext($access, $claims->sub, $this->settings->organizationId);
            $expires = min(time()+180, $claims->exp, $profile['tokenExpiresAt']);
            if ($expires<=time()) throw new RuntimeException('Expired local session');
            $localId = $this->users->upsert($profile);
            // Rotate and destroy previous product session, do not copy central JWT.
            $request->session()->invalidate();
            $request->session()->regenerateToken();
            $request->session()->put('rp', [
                'localUserId'=>$localId, 'subject'=>$claims->sub,
                'accessToken'=>$access, 'expiresAt'=>$expires,
            ]);
            return redirect()->away($this->settings->origin.'/api/me',303)->header('Cache-Control','no-store');
        } catch (Throwable) {
            return response()->json(['error'=>'invalid_login'],401)->header('Cache-Control','no-store');
        }
    }

    private function identity(Request $request): ?array
    {
        $session = $request->session()->get('rp');
        if (!is_array($session) || ($session['expiresAt']??0)<=time()) {
            $request->session()->forget('rp');
            return null;
        }
        try {
            $profile = $this->sdk()->productContext($session['accessToken'], $session['subject'], $this->settings->organizationId);
            if ($session['expiresAt']<=time()) throw new RuntimeException('Expired local session');
            return ['localUserId'=>$session['localUserId'],'localExpiresAt'=>$session['expiresAt'],'identity'=>$profile];
        } catch (Throwable) {
            $request->session()->forget('rp');
            return null;
        }
    }

    public function me(Request $request)
    {
        $profile = $this->identity($request);
        return response()->json($profile === null ? ['error'=>'unauthenticated'] :
            [...$profile,'csrfToken'=>$request->session()->token()], $profile === null ? 401 : 200)
            ->header('Cache-Control','no-store');
    }
    public function protectedResource(Request $request)
    {
        $profile = $this->identity($request);
        $status = $profile === null ? 401 :
            (in_array($this->settings->permission,$profile['identity']['permissions'],true) ? 200 : 403);
        return response()->json(['allowed'=>$status===200],$status)->header('Cache-Control','no-store');
    }
    public function logout(Request $request)
    {
        if ($request->headers->get('Origin')!==$this->settings->origin) {
            return response()->json(['error'=>'invalid_origin'],403)->header('Cache-Control','no-store');
        }
        $request->session()->invalidate();
        $request->session()->regenerateToken();
        return response()->json(['ok'=>true])->header('Cache-Control','no-store');
    }
}
