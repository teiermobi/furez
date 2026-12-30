# Recipes

The FUREZ recipe collection. Both apps, the one for the Mac and the one for the phone, show it under **Collection** and
take a recipe from there into your own with one tap. They carry a copy of [collection.json](collection.json), so it is
there offline as well, and look for a newer one at most once a day. That request goes to GitHub and says nothing about
you or your camera; like every website, GitHub sees the network address it comes from. Your own recipes are never changed
by it.

## Suggesting a recipe

Suggestions are welcome, as an issue or as a pull request that changes `collection.json`. What it needs:

- Your own recipe, made on your own camera. Nothing copied from other sites, books or apps.
- A name of its own in German and English, up to 20 characters. No names of films, brands or photographers.
- What it is for, in German and English, up to 32 characters.
- Settings that an X-E5 accepts.

By suggesting it you agree that it becomes part of this repository under its [licence](../LICENSE). What goes in is
decided by the owner of the repository alone, and not every good recipe will.

## The file

| Field           | Meaning                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| `schemaVersion` | Changes only when apps that are out there could no longer read the file. They then keep what they have. |
| `updated`       | The day of the last change. Has to move with every change, as the later file wins.                      |
| `groups`        | The headings, in the order of `order`.                                                                  |
| `id`            | Stays for good, also when the name changes: by it the apps know what someone has taken or seen.         |
| `added`         | The day it came in. New ones are marked until they have been seen.                                      |
| `scenes`        | The sample photos it is shown on, the best one first.                                                   |
| `settings`      | Every setting, in the words of [schema.ts](../packages/domain/src/recipe/schema.ts).                    |
| `advice`        | `minIso`: what the dynamic range needs (DR200 250, DR400 500). `exposureCompensation`: a range.         |

`npm test` checks all of this, and so does every pull request.
