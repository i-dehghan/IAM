namespace Imbria.Client;

[System.Obsolete("Use ImbriaClient instead.")]
public sealed class IamClient(HttpClient http, string issuer, string clientId, string clientSecret)
    : ImbriaClient(http, issuer, clientId, clientSecret) { }
