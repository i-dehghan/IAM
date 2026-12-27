<?php
declare(strict_types=1);

namespace App;

use Illuminate\Support\Facades\Http;
use Jumbojett\OpenIDConnectClient;
use RuntimeException;

/** Standard OIDC engine with Laravel-managed, one-use transaction state. */
final class ProductOidc extends OpenIDConnectClient
{
    private array $transaction;
    private ?string $redirectUrl = null;
    public function __construct(private readonly ProductConfig $settings, array $transaction = [])
    {
        parent::__construct($settings->issuer, $settings->clientId, $settings->secret, $settings->issuer);
        $this->transaction = $transaction;
        $this->setRedirectURL($settings->origin.'/callback');
        $this->setCodeChallengeMethod('S256');
        $this->setIssuerValidator(fn(string $iss): bool => $iss === $settings->issuer);
        $this->setTimeout(8);
        $this->addScope($settings->scopes);

        // Trust discovery from the configured issuer only, and never follow
        // redirects when sending a client secret or authorization code.
        $metadata = Http::timeout(8)->withoutRedirecting()
            ->get($settings->issuer.'/.well-known/openid-configuration');
        if (!$metadata->successful()) throw new RuntimeException('Discovery failed');
        $m = $metadata->json();
        if (!is_array($m) || ($m['issuer']??null)!==$settings->issuer ||
            !in_array('S256', $m['code_challenge_methods_supported']??[], true) ||
            !in_array('RS256', $m['id_token_signing_alg_values_supported']??[], true) ||
            !in_array('client_secret_basic', $m['token_endpoint_auth_methods_supported']??[], true)) {
            throw new RuntimeException('Unexpected issuer capabilities');
        }
        foreach (['authorization_endpoint','token_endpoint','jwks_uri'] as $name) {
            if (!is_string($m[$name]??null)) throw new RuntimeException('Missing OIDC endpoint');
            $this->assertEndpoint($m[$name]);
        }
        // Only fields required for this confidential authorization-code flow.
        $this->providerConfigParam([
            'issuer'=>$settings->issuer,
            'authorization_endpoint'=>$m['authorization_endpoint'],
            'token_endpoint'=>$m['token_endpoint'],
            'jwks_uri'=>$m['jwks_uri'],
            'code_challenge_methods_supported'=>['S256'],
            'token_endpoint_auth_methods_supported'=>['client_secret_basic'],
        ]);
    }

    private function assertEndpoint(string $url): void
    {
        $a = parse_url($this->settings->issuer);
        $b = parse_url($url);
        if (!is_array($b) || isset($b['user']) || isset($b['pass']) || isset($b['fragment'])) {
            throw new RuntimeException('Untrusted OIDC endpoint');
        }
        foreach (['scheme','host','port'] as $key) {
            if (($a[$key]??null)!==($b[$key]??null)) throw new RuntimeException('Untrusted OIDC endpoint');
        }
    }

    protected function fetchURL(string $url, ?string $post_body = null, array $headers = [])
    {
        $this->assertEndpoint($url);
        $map = [];
        foreach ($headers as $line) {
            [$name,$value] = explode(':', $line, 2);
            $map[$name] = trim($value);
        }
        $request = Http::timeout(8)->withoutRedirecting()->withHeaders($map)->acceptJson();
        $response = $post_body === null ? $request->get($url) :
            $request->withBody($post_body, 'application/x-www-form-urlencoded')->send('POST', $url);
        if (!$response->successful()) throw new RuntimeException('OIDC upstream rejected request');
        $this->responseCode = $response->status();
        $this->responseContentType = $response->header('Content-Type');
        return $response->body();
    }

    // Adapt library state storage and redirect to Laravel; no native PHP
    // session, raw header()/exit or custom token-signing protocol.
    protected function getSessionKey(string $key) { return $this->transaction[$key] ?? false; }
    protected function setSessionKey(string $key, $value) { $this->transaction[$key] = $value; }
    protected function unsetSessionKey(string $key) { unset($this->transaction[$key]); }
    protected function commitSession() {}
    public function redirect(string $url) { $this->assertEndpoint($url); $this->redirectUrl = $url; }
    public function transaction(): array { return $this->transaction; }
    public function authorizationUrl(): string
    {
        if (!$this->redirectUrl) throw new RuntimeException('Missing authorization redirect');
        return $this->redirectUrl;
    }
    public function run(array $input): bool
    {
        // Vendor engine consumes PHP request globals; supply only validated
        // callback query parameters (not cookies or request body).
        $previous = $_REQUEST;
        try { $_REQUEST = $input; return $this->authenticate(); }
        finally { $_REQUEST = $previous; }
    }

    public function verifySignatures(string $jwt)
    {
        $h = $this->decodeJWT($jwt);
        if (!is_object($h) || ($h->alg??null)!=='RS256' || !is_string($h->kid??null) ||
            isset($h->jwk) || isset($h->jku) || isset($h->x5u)) {
            throw new RuntimeException('Unexpected ID token signature algorithm or key reference');
        }
        parent::verifySignatures($jwt);
    }

    protected function verifyJWTClaims($claims, ?string $accessToken = null): bool
    {
        // Strict application policy: nonce and exp must be present, client must
        // be the intended audience; vendor library verifies signature/claims.
        $expectedNonce = $this->getSessionKey('openid_connect_nonce');
        $aud = $claims->aud ?? null;
        return is_string($expectedNonce) && $expectedNonce !== '' &&
            is_string($claims->nonce??null) && hash_equals($expectedNonce, $claims->nonce) &&
            ($claims->iss??null)===$this->settings->issuer &&
            ($aud===$this->settings->clientId || $aud===[$this->settings->clientId]) &&
            (!isset($claims->azp) || $claims->azp===$this->settings->clientId) &&
            is_string($claims->sub??null) && $claims->sub !== '' &&
            is_int($claims->exp??null) && $claims->exp > time() &&
            is_int($claims->iat??null) && $claims->iat <= time()+30 &&
            (!isset($claims->nbf) || (is_int($claims->nbf) && $claims->nbf <= time()+30)) &&
            parent::verifyJWTClaims($claims, $accessToken);
    }
}
