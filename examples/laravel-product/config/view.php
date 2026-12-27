<?php
$directory = env('PRODUCT_RUNTIME_DIR', base_path('.data')).'/views';
if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) throw new RuntimeException('View cache unavailable');
return ['paths'=>[resource_path('views')], 'compiled'=>$directory];
