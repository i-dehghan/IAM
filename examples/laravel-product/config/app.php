<?php
return [
    'name' => 'Imbria Laravel Product',
    'env' => env('APP_ENV', 'production'),
    'debug' => false,
    'url' => env('PRODUCT_ORIGIN', 'https://localhost'),
    'timezone' => 'UTC',
    'locale' => 'en',
    'fallback_locale' => 'en',
    'cipher' => 'AES-256-CBC',
    'key' => env('APP_KEY'),
    'previous_keys' => [],
];
