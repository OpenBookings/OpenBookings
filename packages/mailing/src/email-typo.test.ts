import { describe, expect, test } from "bun:test";
import { suggestEmail } from "./email-typo";

describe("suggestEmail", () => {
  test.each([
    ["jan@gmial.com", "jan@gmail.com"],
    ["jan@gmai.com", "jan@gmail.com"],
    ["jan@gmaill.com", "jan@gmail.com"],
    ["jan@gnail.com", "jan@gmail.com"],
    ["jan@gmail.con", "jan@gmail.com"],
    ["jan@gmail.co", "jan@gmail.com"],
    ["jan@gmail", "jan@gmail.com"],
    ["jan@gmail.nl", "jan@gmail.com"],
    ["jan@gmial.con", "jan@gmail.com"],
    ["jan@hotmial.nl", "jan@hotmail.nl"],
    ["jan@hotmal.co.uk", "jan@hotmail.co.uk"],
    ["jan@outlok.com", "jan@outlook.com"],
    ["jan@iclud.com", "jan@icloud.com"],
    ["jan@zigo.nl", "jan@ziggo.nl"],
    ["  Jan.Smit+hotel@GMIAL.com ", "Jan.Smit+hotel@gmail.com"],
  ])("%s → %s", (typed, meant) => {
    expect(suggestEmail(typed)).toBe(meant);
  });

  test.each([
    "jan@gmail.com",
    "jan@GMAIL.com",
    "jan@googlemail.com",
    "jan@mail.com",
    "jan@email.com",
    "jan@ymail.com",
    "jan@gmx.com",
    "jan@gmx.net",
    "jan@live.nl",
    "jan@live.com",
    "jan@me.com",
    "jan@msn.com",
    "jan@kpnplanet.nl",
    "jan@planet.nl",
    "jan@home.nl",
    "jan@hotmail.no",
    "jan@hotmail.it",
    "jan@outlook.fr",
    "jan@outlook.be",
    "jan@yahoo.ca",
    "jan@yahoo.co.uk",
    "jan@proton.me",
    "jan@hoteldegouden-leeuw.nl",
    "jan@mail.hotel.nl",
    "gmial.com",
    "@gmial.com",
    "",
  ])("leaves %s alone", (typed) => {
    expect(suggestEmail(typed)).toBeNull();
  });
});
