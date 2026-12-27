<?php
return [
    'default' => 'sqlite',
    'connections' => ['sqlite' => [
        'driver' => 'sqlite',
        'database' => env('PRODUCT_DB_PATH', base_path('.data/product.sqlite')),
        'prefix' => '',
        'foreign_key_constraints' => true,
        'busy_timeout' => 5000,
    ]],
];
