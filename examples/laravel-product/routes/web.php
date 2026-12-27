<?php
use App\ProductController;
use Illuminate\Support\Facades\Route;

// Server-side Laravel encrypted file sessions; file cache provides route locks.
Route::get('/health', fn()=>response()->json(['ok'=>true]));
Route::get('/login', [ProductController::class,'login'])->block(20,20);
Route::get('/callback', [ProductController::class,'callback'])->block(20,20);
Route::get('/api/me', [ProductController::class,'me'])->block(20,20);
Route::get('/api/protected', [ProductController::class,'protectedResource'])->block(20,20);
Route::post('/logout', [ProductController::class,'logout'])->block(20,20);
