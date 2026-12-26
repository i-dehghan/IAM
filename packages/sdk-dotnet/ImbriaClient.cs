namespace Iam.Client;

/// <summary>New product-facing alias; existing IamClient consumers remain compatible.</summary>
public sealed class ImbriaClient(HttpClient http, string issuer, string clientId, string clientSecret)
    : IamClient(http, issuer, clientId, clientSecret) { }
