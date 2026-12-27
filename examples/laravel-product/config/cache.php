<?php
$directory = env('PRODUCT_RUNTIME_DIR', base_path('.data')).'/cache';
if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) throw new RuntimeException('Cache storage unavailable');
return [
    'default' => 'file',
    'stores' => ['file' => [
        'driver' => 'file',
        'path' => $directory,
        'lock_path' => $directory,
    ]],
    'prefix' => 'imbria-product-'.env('IMBRIA_CLIENT_ID', 'example'),
];
