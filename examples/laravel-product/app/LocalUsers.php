<?php
declare(strict_types=1);

namespace App;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;

final class LocalUsers
{
    public function upsert(array $profile): string
    {
        $file = config('database.connections.sqlite.database');
        if (!is_string($file) || $file === '') throw new RuntimeException('Invalid local database');
        if (!is_dir(dirname($file))) mkdir(dirname($file), 0700, true);
        if (!is_file($file)) {
            // Restrict newly created user DB permissions in standalone example.
            $h = fopen($file, 'x');
            if ($h !== false) { fclose($h); chmod($file, 0600); }
        }
        DB::statement('CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, identity_issuer TEXT NOT NULL,
            identity_subject TEXT NOT NULL, name TEXT, username TEXT, email TEXT, mobile TEXT,
            UNIQUE (organization_id, identity_issuer, identity_subject)
        )');
        $identity = ['organization_id'=>$profile['organizationId'],
            'identity_issuer'=>$profile['issuer'], 'identity_subject'=>$profile['subject']];
        return DB::transaction(function () use ($profile, $identity): string {
            // Never update the local primary key when mutable attributes change.
            DB::table('users')->upsert([[
                'id'=>(string)Str::uuid(), ...$identity,
                'name'=>$profile['name']??null, 'username'=>$profile['username']??null,
                'email'=>$profile['email']??null, 'mobile'=>$profile['mobile']??null,
            ]], ['organization_id','identity_issuer','identity_subject'],
                ['name','username','email','mobile']);
            $id = DB::table('users')->where($identity)->value('id');
            if (!is_string($id)) throw new RuntimeException('Local identity mapping failed');
            return $id;
        });
    }
}
