-- ONLY THE RECIPIENT MAY CHANGE A MESSAGE, AND ONLY ITS is_read.
-- Before: "Users can update messages" had USING (you are in the conversation)
-- and no WITH CHECK, and anon + authenticated held UPDATE on every column, so a
-- participant could rewrite or reattribute the other's messages, and a sender
-- could edit their own after it was read. Proven on the two fixtures by
-- scripts/prove-messages-update-locked.mjs --expect=hole (9 Dec 2026).
-- The app only ever sends update({ is_read: true }) for messages someone else
-- sent. service_role and postgres keep full UPDATE (erasure writes '[deleted]').

revoke update on public.messages from anon, authenticated;
grant update (is_read) on public.messages to authenticated;

drop policy if exists "Users can update messages" on public.messages;

create policy "Recipients can mark messages read" on public.messages
  for update to authenticated
  using (
    sender_id <> auth.uid()
    and conversation_id in (
      select conversations.id from public.conversations
      where conversations.participant_1 = auth.uid() or conversations.participant_2 = auth.uid()
    )
  )
  with check (
    sender_id <> auth.uid()
    and conversation_id in (
      select conversations.id from public.conversations
      where conversations.participant_1 = auth.uid() or conversations.participant_2 = auth.uid()
    )
  );

notify pgrst, 'reload schema';
