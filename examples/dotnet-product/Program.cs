using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Imbria.Client;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.Sqlite;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

static string Required(string key) => Environment.GetEnvironmentVariable(key) is { Length: >0 } value
    ? value : throw new InvalidOperationException("Missing setting: " + key);
static Uri Trusted(string value)
{
    var uri = new Uri(value, UriKind.Absolute);
    if ((uri.Scheme != "https" && !(uri.Scheme == "http" && uri.IsLoopback &&
          Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT") == "Development"))
        || uri.UserInfo.Length != 0 || uri.Query.Length != 0 || uri.Fragment.Length != 0)
        throw new InvalidOperationException("HTTPS required outside development loopback");
    return uri;
}
var origin = Trusted(Required("PRODUCT_ORIGIN"));
var issuer = Trusted(Required("IMBRIA_ISSUER"));
if (origin.AbsolutePath != "/") throw new InvalidOperationException("PRODUCT_ORIGIN must be an origin");
var product = origin.GetLeftPart(UriPartial.Authority);
var issuerName = issuer.AbsoluteUri.TrimEnd('/');
var clientId = Required("IMBRIA_CLIENT_ID");
if (!Regex.IsMatch(clientId, "^[a-z][a-z0-9-]{2,63}$")) throw new InvalidOperationException("Invalid client ID");
var secret = Required("IMBRIA_CLIENT_SECRET");
var tenant = Required("IMBRIA_ORGANIZATION_ID");
if (!Guid.TryParseExact(tenant, "D", out _)) throw new InvalidOperationException("Invalid organization ID");
var permission = Required("PRODUCT_PERMISSION");
var scopes = (Environment.GetEnvironmentVariable("PRODUCT_SCOPE") ?? "openid profile email")
    .Split(' ', StringSplitOptions.RemoveEmptyEntries);
if (!scopes.Contains("openid")) throw new InvalidOperationException("openid required");
var secure = origin.Scheme == "https";
var cookieName = (secure ? "__Host-" : "") + "dotnet-rp-" + clientId + "-session";
var path = Path.GetFullPath(Required("PRODUCT_DB_PATH"));
Directory.CreateDirectory(Path.GetDirectoryName(path)!);
var users = new LocalUsers(path);
var backchannel = new HttpClient(new IssuerHandler(issuer) { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(8) };
var sdk = new ImbriaClient(backchannel, issuerName, clientId, secret);
var tickets = new LocalTickets();
var builder = WebApplication.CreateBuilder(args);
builder.Logging.ClearProviders(); // Example must not log callback codes, tokens or passwords.
builder.WebHost.UseUrls("http://127.0.0.1:" + (Environment.GetEnvironmentVariable("PORT") ?? origin.Port.ToString()));
builder.Services.AddDataProtection().UseEphemeralDataProtectionProvider();
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(o =>
    {
        o.Cookie.Name = cookieName;
        o.Cookie.Path = "/";
        o.Cookie.HttpOnly = true;
        o.Cookie.SameSite = SameSiteMode.Lax;
        o.Cookie.SecurePolicy = secure ? CookieSecurePolicy.Always : CookieSecurePolicy.None;
        o.SessionStore = tickets;
        o.SlidingExpiration = false;
        o.ExpireTimeSpan = TimeSpan.FromSeconds(180);
        o.Events.OnRedirectToLogin = ctx => { ctx.Response.StatusCode = 401; return Task.CompletedTask; };
        o.Events.OnRedirectToAccessDenied = ctx => { ctx.Response.StatusCode = 403; return Task.CompletedTask; };
    })
    .AddOpenIdConnect("imbria", o =>
    {
        o.Authority = issuerName;
        o.RequireHttpsMetadata = secure || issuer.Scheme == "https";
        o.Backchannel = backchannel;
        o.ClientId = clientId;
        o.ClientSecret = secret;
        o.CallbackPath = "/callback";
        o.ResponseType = OpenIdConnectResponseType.Code;
        o.ResponseMode = OpenIdConnectResponseMode.Query;
        o.UsePkce = true;
        o.SaveTokens = true;
        o.MapInboundClaims = false;
        o.Scope.Clear();
        foreach (var scope in scopes) o.Scope.Add(scope);
        o.RemoteAuthenticationTimeout = TimeSpan.FromMinutes(5);
        o.CorrelationCookie.SameSite = o.NonceCookie.SameSite = SameSiteMode.Lax;
        o.CorrelationCookie.SecurePolicy = o.NonceCookie.SecurePolicy =
            secure ? CookieSecurePolicy.Always : CookieSecurePolicy.None;
        o.TokenValidationParameters = StrictValidation();
        o.Events.OnRedirectToIdentityProvider = c =>
        {
            if (!IssuerHandler.IsTrusted(issuer, new Uri(c.ProtocolMessage.IssuerAddress)))
                throw new InvalidOperationException("Untrusted authorization endpoint");
            c.ProtocolMessage.RedirectUri = product + "/callback";
            return Task.CompletedTask;
        };
        // Imbria confidential clients use client_secret_basic; retain middleware's
        // protected state, nonce, correlation cookie and PKCE code verifier.
        o.Events.OnAuthorizationCodeReceived = async c =>
        {
            var tokenRequest = c.TokenEndpointRequest!;
            var endpoint = new Uri(
                (await o.ConfigurationManager!.GetConfigurationAsync(c.HttpContext.RequestAborted)).TokenEndpoint);
            using var request = new HttpRequestMessage(HttpMethod.Post, endpoint);
            request.Headers.Authorization = new AuthenticationHeaderValue("Basic",
                Convert.ToBase64String(Encoding.UTF8.GetBytes(Uri.EscapeDataString(clientId) + ":" + Uri.EscapeDataString(secret))));
            request.Content = new FormUrlEncodedContent(tokenRequest.Parameters
                .Where(x => x.Key is not ("client_secret" or "client_id"))
                .Select(x => new KeyValuePair<string,string>(x.Key, x.Value)));
            using var result = await backchannel.SendAsync(request, c.HttpContext.RequestAborted);
            result.EnsureSuccessStatusCode();
            c.HandleCodeRedemption(new OpenIdConnectMessage(await result.Content.ReadAsStringAsync(c.HttpContext.RequestAborted)));
        };
        o.Events.OnTokenValidated = async c =>
        {
            // Validate the code-flow ID token signature explicitly as well as
            // the standard OIDC middleware's state, nonce and token checks.
            var raw = c.SecurityToken.RawData;
            var config = await o.ConfigurationManager!.GetConfigurationAsync(c.HttpContext.RequestAborted);
            if (config.Issuer != issuerName) throw new SecurityTokenException("Untrusted issuer");
            var rules = StrictValidation();
            rules.IssuerSigningKeys = config.SigningKeys;
            var validated = await new JsonWebTokenHandler().ValidateTokenAsync(raw, rules);
            if (!validated.IsValid) throw new SecurityTokenException("Invalid ID token signature");
            c.Properties!.Items["central-id-exp"] = new DateTimeOffset(c.SecurityToken.ValidTo).ToUnixTimeSeconds().ToString();
        };
        o.Events.OnTicketReceived = async c =>
        {
            var sub = c.Principal?.FindFirst("sub")?.Value ?? throw new SecurityTokenException("Missing subject");
            var access = c.Properties!.GetTokenValue("access_token") ?? throw new SecurityTokenException("Missing access token");
            var context = await sdk.ProductContext(access, sub, tenant, c.HttpContext.RequestAborted);
            var end = Math.Min(Math.Min(long.Parse(c.Properties!.Items["central-id-exp"]!), context.GetProperty("tokenExpiresAt").GetInt64()),
                DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 180);
            if (end <= DateTimeOffset.UtcNow.ToUnixTimeSeconds()) throw new SecurityTokenException("Expired session");
            var id = users.Upsert(context);
            c.Principal = new ClaimsPrincipal(new ClaimsIdentity(new[] {
                new Claim(ClaimTypes.NameIdentifier,id), new Claim("central-sub",sub)
            }, CookieAuthenticationDefaults.AuthenticationScheme));
            // Token is only in the server-side ticket store, never in the browser or local user table.
            c.Properties.StoreTokens(new[] { new AuthenticationToken { Name="access_token", Value=access } });
            c.Properties.ExpiresUtc = DateTimeOffset.FromUnixTimeSeconds(end);
            c.Properties.AllowRefresh = false;
            c.Properties.IsPersistent = false;
            await c.HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        };
        o.Events.OnRemoteFailure = c =>
        {
            c.HandleResponse();
            c.Response.StatusCode = 400;
            return c.Response.WriteAsync("Invalid login transaction");
        };
    });
TokenValidationParameters StrictValidation() => new()
{
    ValidateIssuer = true, ValidIssuer = issuerName, ValidateAudience = true, ValidAudience = clientId,
    ValidateIssuerSigningKey = true, RequireSignedTokens = true, RequireExpirationTime = true,
    ValidateLifetime = true, ClockSkew = TimeSpan.Zero, ValidAlgorithms = new[] { SecurityAlgorithms.RsaSha256 }
};
var app = builder.Build();
app.Use(async (ctx, next) =>
{
    ctx.Response.Headers.CacheControl = "no-store";
    ctx.Response.Headers["Referrer-Policy"] = "no-referrer";
    ctx.Response.Headers["X-Content-Type-Options"] = "nosniff";
    try { await next(); }
    catch (Exception) when (!ctx.Response.HasStarted)
    { ctx.Response.StatusCode = 401; await ctx.Response.WriteAsync("Authentication unavailable"); }
});
app.UseAuthentication();
app.MapGet("/health", () => Results.Json(new { ok = true }));
app.MapGet("/login", () => Results.Challenge(new AuthenticationProperties { RedirectUri = product + "/api/me" }, new[] { "imbria" }));
async Task<(JsonElement Identity,string LocalId,long Expires)?> Context(HttpContext ctx)
{
    var ticket = await ctx.AuthenticateAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    if (!ticket.Succeeded || ticket.Properties?.ExpiresUtc is not { } exp || exp <= DateTimeOffset.UtcNow) return null;
    try
    {
        var subject = ticket.Principal!.FindFirst("central-sub")!.Value;
        var local = ticket.Principal.FindFirst(ClaimTypes.NameIdentifier)!.Value;
        var value = await sdk.ProductContext(ticket.Properties.GetTokenValue("access_token")!, subject, tenant, ctx.RequestAborted);
        if (exp <= DateTimeOffset.UtcNow || !tickets.IsActive(ticket.Principal, ticket.Properties)) return null;
        return (value, local, exp.ToUnixTimeSeconds());
    }
    catch { await ctx.SignOutAsync(); return null; }
}
app.MapGet("/api/me", async (HttpContext ctx) => await Context(ctx) is { } c
    ? Results.Json(new { localUserId = c.LocalId, localExpiresAt = c.Expires, identity = c.Identity })
    : Results.Unauthorized());
app.MapGet("/api/protected", async (HttpContext ctx) => await Context(ctx) is not { } c
    ? Results.Unauthorized()
    : c.Identity.GetProperty("permissions").EnumerateArray().Any(x => x.GetString() == permission)
        ? Results.Json(new { allowed = true, localUserId = c.LocalId }) : Results.StatusCode(403));
app.MapPost("/logout", async (HttpContext ctx) =>
{
    if (ctx.Request.Headers.Origin.ToString() != product) return Results.StatusCode(403);
    await ctx.SignOutAsync();
    return Results.Json(new { ok = true });
});
await app.RunAsync();

sealed class IssuerHandler(Uri issuer) : HttpClientHandler
{
    public static bool IsTrusted(Uri issuer, Uri uri) =>
        uri.Scheme == issuer.Scheme && uri.Authority == issuer.Authority && uri.UserInfo.Length == 0;
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        if (request.RequestUri is not { } uri || !IsTrusted(issuer, uri))
            throw new InvalidOperationException("Untrusted issuer endpoint");
        return base.SendAsync(request, ct);
    }
}

sealed class LocalTickets : ITicketStore
{
    private readonly Dictionary<string, AuthenticationTicket> _tickets = new();
    private readonly object _gate = new();
    public Task<string> StoreAsync(AuthenticationTicket ticket)
    {
        lock (_gate)
        {
            foreach (var key in _tickets.Where(x => x.Value.Properties.ExpiresUtc <= DateTimeOffset.UtcNow).Select(x => x.Key).ToArray())
                _tickets.Remove(key);
            if (_tickets.Count >= 1000) throw new InvalidOperationException("Session capacity exceeded");
            var id = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            ticket.Properties.Items["ticket-id"] = id;
            _tickets.Add(id, ticket);
            return Task.FromResult(id);
        }
    }
    public Task RenewAsync(string key, AuthenticationTicket ticket) { lock (_gate) { if (_tickets.ContainsKey(key)) _tickets[key] = ticket; } return Task.CompletedTask; }
    public Task<AuthenticationTicket?> RetrieveAsync(string key) { lock (_gate) { return Task.FromResult(_tickets.TryGetValue(key,out var t) && t.Properties.ExpiresUtc > DateTimeOffset.UtcNow ? t : null); } }
    public Task RemoveAsync(string key) { lock (_gate) _tickets.Remove(key); return Task.CompletedTask; }
    public bool IsActive(ClaimsPrincipal principal, AuthenticationProperties properties)
    {
        lock (_gate) return properties.Items.TryGetValue("ticket-id", out var id) && id != null &&
            _tickets.TryGetValue(id, out var ticket) && ticket.Properties.ExpiresUtc > DateTimeOffset.UtcNow &&
            ticket.Principal.FindFirst(ClaimTypes.NameIdentifier)?.Value == principal.FindFirst(ClaimTypes.NameIdentifier)?.Value;
    }
}

sealed class LocalUsers
{
    private readonly string _connection;
    public LocalUsers(string path)
    {
        _connection = new SqliteConnectionStringBuilder { DataSource = path }.ToString();
        using var conn = new SqliteConnection(_connection);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS users (
              id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, identity_issuer TEXT NOT NULL,
              identity_subject TEXT NOT NULL, name TEXT, username TEXT, email TEXT, mobile TEXT,
              UNIQUE(organization_id, identity_issuer, identity_subject)
            )
            """;
        cmd.ExecuteNonQuery();
    }
    public string Upsert(JsonElement p)
    {
        using var conn = new SqliteConnection(_connection);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO users (id, organization_id, identity_issuer, identity_subject, name, username, email, mobile)
            VALUES ($id,$org,$issuer,$subject,$name,$username,$email,$mobile)
            ON CONFLICT(organization_id,identity_issuer,identity_subject) DO UPDATE SET
            name=excluded.name,username=excluded.username,email=excluded.email,mobile=excluded.mobile RETURNING id
            """;
        cmd.Parameters.AddWithValue("$id",Guid.NewGuid().ToString());
        foreach (var pair in new[] { ("$org","organizationId"), ("$issuer","issuer"), ("$subject","subject"), ("$name","name"), ("$username","username"), ("$email","email"), ("$mobile","mobile") })
            cmd.Parameters.AddWithValue(pair.Item1, p.TryGetProperty(pair.Item2,out var v) && v.ValueKind == JsonValueKind.String ? (object)v.GetString()! : DBNull.Value);
        return (string)cmd.ExecuteScalar()!;
    }
}
