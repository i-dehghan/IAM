<?php
declare(strict_types=1);

namespace App;

use RuntimeException;

final class ProductConfig
{
    public readonly string $origin;
    public readonly string $issuer;
    public readonly string $clientId;
    public readonly string $secret;
    public readonly string $organizationId;
    public readonly array $scopes;
    public readonly string $permission;
    public function __construct()
    {
        $this->origin = $this->url('origin', true);
        $this->issuer = $this->url('issuer', false);
        $this->clientId = $this->required('client_id');
        $this->secret = $this->required('client_secret');
        $this->organizationId = $this->required('organization_id');
        $this->permission = $this->required('permission');
        if (!preg_match('/^[a-z][a-z0-9-]{2,63}$/D', $this->clientId) ||
            !preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iD', $this->organizationId)) {
            throw new RuntimeException('Invalid product configuration');
        }
        $scopes = array_values(array_unique(explode(' ', $this->required('scope'))));
        if (!in_array('openid', $scopes, true) ||
            array_diff($scopes, ['openid','profile','email','phone'])) {
            throw new RuntimeException('Request only supported user identity scopes');
        }
        $this->scopes = array_values(array_diff($scopes, ['openid']));
        $key = config('app.key');
        if (!is_string($key) || !str_starts_with($key, 'base64:') ||
            strlen(base64_decode(substr($key, 7), true) ?: '') !== 32) {
            throw new RuntimeException('Product APP_KEY requires 32 independent random bytes');
        }
    }
    private function required(string $name): string
    {
        $v = config('product.'.$name);
        if (!is_string($v) || $v === '') throw new RuntimeException('Missing product configuration');
        return $v;
    }
    private function url(string $name, bool $origin): string
    {
        $v = rtrim($this->required($name), '/');
        $u = parse_url($v);
        if (!is_array($u) || empty($u['host']) || isset($u['user']) ||
            isset($u['pass']) || isset($u['query']) || isset($u['fragment']) ||
            ($origin && !empty($u['path']))) throw new RuntimeException('Invalid URL configuration');
        $local = in_array($u['host'], ['127.0.0.1','localhost','[::1]'], true);
        if (($u['scheme']??null) !== 'https' &&
            !(($u['scheme']??null)==='http' && $local && app()->environment(['local','testing']))) {
            throw new RuntimeException('HTTPS required outside development loopback');
        }
        return $v;
    }
}
