-- Galeria de peças VIP. Não altera fotos existentes, seleções nem limites dos planos.
begin;
alter table public.vip_mini_options
  add column if not exists gallery_images text[];
notify pgrst, 'reload schema';
commit;
