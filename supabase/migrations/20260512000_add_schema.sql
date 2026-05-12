alter role authenticator set pgrst.db_schemas to 'public, storage, bepara, kanak, chitragupta';
notify pgrst, 'reload config';
