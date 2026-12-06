# The fruit bowl 🍌

A bowl of your own, up on a cloud you rent. Every banana one of your kitchens peels is put in the bowl, and your
other kitchens help themselves instead of peeling it again.

Nobody here will tell you what a banana is, or what peeling one means. If you found this folder, you know.

This isn't part of the official OpenSing. One person made it for their own parties. It isn't supported, and you use
it at your own risk.

## What's in this folder

- `src/index.js`, `schema.sql` and `wrangler.jsonc`: the bowl itself, which you set down once.
- `addon.py` and `addon.json`: the kitchen's half. OpenSing fetches them by itself; they're here so you can read what they do.

## What you need

- A spot on the cloud with the orange logo: the one that rents out workers, buckets and small databases, and keeps a
  doorman it likes to call Zero Trust. The bucket asks for a payment card, though a small bowl stays inside what's free.
- An address you own that the same cloud looks after. The bowl gets a name under it, such as `bowl.example.com`.
- Node.js on your computer.
- OpenSing, with its secret already tickled out of it.

## Setting the bowl down

Do this once, in this folder. The cloud's own tool does the work: `npx wrangler login` first, so it knows you.

1. **The bucket**, where the fruit goes:
   `npx wrangler r2 bucket create fruit-bowl`
2. **The list**, so the bowl knows what's in it:
   `npx wrangler d1 create fruit-bowl`
   It answers with an ID. Put that in `wrangler.jsonc` as `database_id`. Then draw up the list:
   `npx wrangler d1 execute fruit-bowl --remote --file schema.sql`
3. **The address**: in `wrangler.jsonc`, change `bowl.example.com` to the name your bowl will have.
4. **The doorman.** In the cloud's Zero Trust pages, add an Access application of the self-hosted kind for that same
   address. Give it one rule that allows you, and only you, however you like to prove who you are. Let a session last
   a month, the longest he remembers a face. Then copy two things into `wrangler.jsonc`:
   - `TEAM_DOMAIN`: your team's name, which looks like `your-team.cloudflareaccess.com`
   - `AUD`: the application's audience tag, a long line of letters and numbers
5. **Put the bowl out:**
   `npx wrangler deploy`

Open the bowl's address in a browser. The doorman should stop you, ask who you are, and then show you a page that
says "Not found". That's the bowl working: there's nothing to see at the front door.

## Telling a kitchen where the bowl is

In OpenSing, open Settings and go to Add-ons, at the end. On the shelf the banana came from there's a second thing,
the fruit bowl. Choose Install: OpenSing fetches the kitchen's half of all this, checks each file against the
fingerprint the shelf lists for it, and refuses anything that doesn't match. A card for the bowl appears. Type the
bowl's address there and choose Sign in. Your browser opens, the doorman has a look at you, and
the kitchen is in. Do the same in each kitchen.

From then on:

- a kitchen puts each banana it has in the bowl, a few minutes after peeling it;
- its search also finds bananas that are only in the bowl (the kitchen needs a music folder chosen for this);
- taking one from the bowl is a matter of seconds, and it then stays in that kitchen too.

The doorman forgets faces after a month. OpenSing says so when it opens, and one click signs you in again.

## Good to know

- Throwing a banana away in one kitchen doesn't take it out of the bowl, or out of the other kitchens.
- Saved lists stay in their own kitchen.
- A very large banana may go in without its skin (the original it was peeled from). It still plays everywhere.
- The bowl checks the doorman's pass itself as well, so it stays shut even if you send the doorman home by mistake.
- Anyone the doorman lets in can take and add fruit. Keep his rule to yourself.
