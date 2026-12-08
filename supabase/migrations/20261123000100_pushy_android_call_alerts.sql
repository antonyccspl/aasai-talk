begin;

alter table public.phone_push_tokens
  rename column expo_push_token to push_token;

alter table public.phone_push_tokens
  add column provider text not null default 'expo';

alter table public.phone_push_tokens
  drop constraint phone_push_tokens_pkey;

alter table public.phone_push_tokens
  add constraint phone_push_tokens_provider_check
  check (provider in ('expo', 'pushy'));

alter table public.phone_push_tokens
  add constraint phone_push_tokens_pkey primary key (provider, push_token);

commit;
