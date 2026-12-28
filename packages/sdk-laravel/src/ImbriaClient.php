<?php
declare(strict_types=1);

namespace Imbria\Client;

use Illuminate\Support\Facades\Http;
use RuntimeException;

/** Server-side IAM client. Store credentials in protected Laravel config, not frontend JS. */
class ImbriaClient
{
    private ?array $metadata = null;
    private readonly string $issuer;
    public function __construct(string $issuer, private readonly string $clientId, private readonly string $clientSecret)
    {
        $parts = parse_url($issuer);
        if (!is_array($parts) || !isset($parts['scheme'], $parts['host']) ||
            ($parts['scheme'] !== 'https' && !($parts['scheme'] === 'http' && in_array($parts['host'], ['localhost','127.0.0.1','[::1]'], true)))) {
            throw new RuntimeException('IAM issuer must use HTTPS');
        }
        $this->issuer = rtrim($issuer,'/');
    }
    private function discovery(): array
    {
        if ($this->metadata !== null) return $this->metadata;
        $m = Http::timeout(8)->withoutRedirecting()->get($this->issuer.'/.well-known/openid-configuration')->throw()->json();
        if (($m['issuer'] ?? null) !== $this->issuer) throw new RuntimeException('IAM issuer mismatch');
        $origin = parse_url($this->issuer);
        foreach (['token_endpoint','introspection_endpoint','revocation_endpoint'] as $key) {
            $endpoint = parse_url($m[$key] ?? '');
            foreach (['scheme','host','port'] as $part) if (($origin[$part]??null)!==($endpoint[$part]??null)) throw new RuntimeException('Untrusted IAM endpoint');
        }
        return $this->metadata = $m;
    }
    private function form(string $endpoint,array $data): array
    {
        $url=$this->discovery()[$endpoint];
        $res=Http::asForm()->timeout(8)->withoutRedirecting()->withBasicAuth(rawurlencode($this->clientId),rawurlencode($this->clientSecret))->post($url,$data)->throw();
        return $res->json() ?? [];
    }
    /** Call only with access token from verified OIDC flow for this product. */
    public function productContext(string $accessToken, string $subject, string $organizationId): array
    {
        if ($accessToken === '' || $subject === '' || $organizationId === '') throw new RuntimeException('Missing expected IAM identity');
        $origin = parse_url($this->issuer);
        $url = $origin['scheme'].'://'.$origin['host'].(isset($origin['port']) ? ':'.$origin['port'] : '').'/api/v1/profile';
        $p = Http::timeout(8)->withoutRedirecting()->withToken($accessToken)->get($url)->throw()->json();
        if (!is_array($p) || ($p['issuer']??null)!==$this->issuer || ($p['application']??null)!==$this->clientId ||
            ($p['subject']??null)!==$subject || ($p['organizationId']??null)!==$organizationId ||
            !is_int($p['tokenExpiresAt']??null) || $p['tokenExpiresAt']<=time() ||
            !is_array($p['roles']??null) || !is_array($p['permissions']??null) ||
            !in_array($p['authorizationMode']??null, ['centralized','identity_only'], true) ||
            ($p['authorizationMode']==='identity_only' && (count($p['roles'])>0 || count($p['permissions'])>0)) || !$this->validPlan($p))
            throw new RuntimeException('IAM product context mismatch');
        return $p;
    }
    private function validPlan(array $profile): bool
    {
        $p=$profile['planEntitlements']??null;
        if (!is_array($p) || !is_bool($p['required']??null) || !is_array($p['modules']??null) ||
            count(array_filter($p['modules'], 'is_string'))!==count($p['modules']) ||
            !array_key_exists('subscription',$p)) return false;
        if (!$p['required']) return ($p['status']??null)==='not_required' && $p['subscription']===null && count($p['modules'])===0;
        if (($p['status']??null)==='inactive') return $p['subscription']===null && count($p['modules'])===0 && count($profile['permissions'])===0;
        $s=$p['subscription'];
        return ($p['status']??null)==='active' && count($p['modules'])>0 && is_array($s) && is_string($s['id']??null) && is_string($s['planId']??null) &&
            is_int($s['version']??null) && $s['version']>0 && is_string($s['name']??null) &&
            is_string($s['startsAt']??null) && strtotime($s['startsAt'])!==false && strtotime($s['startsAt'])<=time() &&
            is_string($s['endsAt']??null) && strtotime($s['endsAt'])>time();
    }
    public function clientCredentials(string $resource,array $scopes): array
    {
        return $this->form('token_endpoint',['grant_type'=>'client_credentials','resource'=>$resource,'scope'=>implode(' ',$scopes)]);
    }
    public function introspect(string $token,string $expectedAudience): array
    {
        $result=$this->form('introspection_endpoint',['token'=>$token]);
        if (($result['active']??false)!==true || ($result['iss']??null)!==$this->issuer ||
            !in_array($expectedAudience,(array)($result['aud']??[]),true)) return ['active'=>false];
        return $result;
    }
    public function revoke(string $token): void { $this->form('revocation_endpoint',['token'=>$token]); }
}
