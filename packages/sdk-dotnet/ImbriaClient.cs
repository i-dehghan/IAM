using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

namespace Imbria.Client;

/// <summary>Server-side OAuth, explicit resource audience. Supply a trusted HttpClient with redirects disabled.</summary>
public class ImbriaClient(HttpClient http, string issuer, string clientId, string clientSecret)
{
    private readonly string _issuer = issuer.TrimEnd('/');
    private JsonElement? _metadata;
    private async Task<JsonElement> Discovery(CancellationToken ct)
    {
        if (_metadata is { } existing) return existing;
        var origin = new Uri(_issuer);
        if (origin.Scheme != "https" && !(origin.Scheme == "http" && origin.IsLoopback))
            throw new InvalidOperationException("IAM requires HTTPS");
        var data = await http.GetFromJsonAsync<JsonElement>(_issuer + "/.well-known/openid-configuration", ct);
        if (data.GetProperty("issuer").GetString() != _issuer) throw new InvalidOperationException("Issuer mismatch");
        foreach (var key in new[] {"token_endpoint","introspection_endpoint","revocation_endpoint"})
            if (new Uri(data.GetProperty(key).GetString()!).GetLeftPart(UriPartial.Authority) != origin.GetLeftPart(UriPartial.Authority))
                throw new InvalidOperationException("Untrusted IAM endpoint");
        _metadata = data;
        return data;
    }
    private async Task<JsonElement> Form(string endpoint, Dictionary<string,string> values, CancellationToken ct)
    {
        var discovery = await Discovery(ct);
        using var request = new HttpRequestMessage(HttpMethod.Post, discovery.GetProperty(endpoint).GetString());
        var basic = Uri.EscapeDataString(clientId) + ":" + Uri.EscapeDataString(clientSecret);
        request.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes(basic)));
        request.Content = new FormUrlEncodedContent(values);
        using var result = await http.SendAsync(request, ct);
        result.EnsureSuccessStatusCode();
        var body = await result.Content.ReadAsStringAsync(ct);
        return JsonSerializer.Deserialize<JsonElement>(string.IsNullOrWhiteSpace(body) ? "{}" : body);
    }
    /// <summary>Call with access token obtained from a verified OIDC flow; expected subject and tenant must be trusted.</summary>
    public async Task<JsonElement> ProductContext(string accessToken, string subject, string organizationId, CancellationToken ct=default)
    {
        if (string.IsNullOrEmpty(accessToken) || string.IsNullOrEmpty(subject) || string.IsNullOrEmpty(organizationId))
            throw new InvalidOperationException("Missing expected IAM identity");
        var origin = new Uri(_issuer);
        if (origin.Scheme != "https" && !(origin.Scheme == "http" && origin.IsLoopback))
            throw new InvalidOperationException("IAM requires HTTPS");
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(origin, "/api/v1/profile"));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        using var result = await http.SendAsync(request, ct);
        result.EnsureSuccessStatusCode();
        var p = await result.Content.ReadFromJsonAsync<JsonElement>(cancellationToken: ct);
        if (p.GetProperty("issuer").GetString()!=_issuer || p.GetProperty("application").GetString()!=clientId ||
            p.GetProperty("subject").GetString()!=subject || p.GetProperty("organizationId").GetString()!=organizationId ||
            p.GetProperty("tokenExpiresAt").GetInt64()<=DateTimeOffset.UtcNow.ToUnixTimeSeconds() ||
            p.GetProperty("roles").ValueKind!=JsonValueKind.Array || p.GetProperty("permissions").ValueKind!=JsonValueKind.Array ||
            !p.TryGetProperty("authorizationMode", out var mode) || mode.GetString() is not ("centralized" or "identity_only") ||
            (mode.GetString()=="identity_only" && (p.GetProperty("roles").GetArrayLength()>0 || p.GetProperty("permissions").GetArrayLength()>0)))
            throw new InvalidOperationException("IAM product context mismatch");
        return p;
    }
    public Task<JsonElement> ClientCredentials(string resource, IEnumerable<string> scopes, CancellationToken ct=default)
        => Form("token_endpoint", new() { ["grant_type"]="client_credentials", ["resource"]=resource, ["scope"]=string.Join(" ",scopes) }, ct);
    public async Task<JsonElement> Introspect(string token,string expectedAudience,CancellationToken ct=default)
    {
        var data = await Form("introspection_endpoint",new() { ["token"]=token },ct);
        if (!data.TryGetProperty("active",out var a) || !a.GetBoolean()
            || !data.TryGetProperty("iss",out var i) || i.GetString()!=_issuer
            || !data.TryGetProperty("aud",out var aud)
            || !(aud.ValueKind==JsonValueKind.String ? aud.GetString()==expectedAudience :
                aud.ValueKind==JsonValueKind.Array && aud.EnumerateArray().Any(v=>v.GetString()==expectedAudience)))
            return JsonSerializer.Deserialize<JsonElement>("{\"active\":false}");
        return data;
    }
    public async Task Revoke(string token,CancellationToken ct=default) => _=await Form("revocation_endpoint",new() { ["token"]=token },ct);
}
