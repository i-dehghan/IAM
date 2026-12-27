<?php
return [
    'origin' => env('PRODUCT_ORIGIN'),
    'issuer' => env('IMBRIA_ISSUER'),
    'client_id' => env('IMBRIA_CLIENT_ID'),
    'client_secret' => env('IMBRIA_CLIENT_SECRET'),
    'organization_id' => env('IMBRIA_ORGANIZATION_ID'),
    'scope' => env('PRODUCT_SCOPE', 'openid profile email'),
    'permission' => env('PRODUCT_PERMISSION'),
];
