<?php
$directory = env('PRODUCT_RUNTIME_DIR', base_path('.data')).'/sessions';
if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) throw new RuntimeException('Session storage unavailable');
return [
    'driver' => 'file',
    'lifetime' => 3,
    'expire_on_close' => true,
    'encrypt' => true,
    'files' => $directory,
    'connection' => null,
    'table' => 'sessions',
    'store' => null,
    'lottery' => [2, 100],
    'cookie' => 'laravel-rp-'.env('IMBRIA_CLIENT_ID', 'example').'-session',
    'path' => '/',
    'domain' => null,
    'secure' => str_starts_with(env('PRODUCT_ORIGIN', 'https://localhost'), 'https://'),
    'http_only' => true,
    'same_site' => 'lax',
    'partitioned' => false,
    'block_store' => 'file',
];
