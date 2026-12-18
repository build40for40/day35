import { describe, expect, it } from "vitest";
import { linkedinKey, matchMember } from "./mentions.ts";

describe("linkedinKey", () => {
  it("reads the profile slug from any form of a LinkedIn profile URL", () => {
    expect(linkedinKey("https://www.linkedin.com/in/Jo-Example/")).toBe("in/jo-example");
    expect(linkedinKey("linkedin.com/in/jo-example?trk=x")).toBe("in/jo-example");
    expect(linkedinKey("https://fr.linkedin.com/in/jo-example")).toBe("in/jo-example");
  });

  it("ignores names and other links", () => {
    expect(linkedinKey("Jo Example")).toBeNull();
    expect(linkedinKey("https://www.linkedin.com/company/fake-ventures")).toBeNull();
    expect(linkedinKey("https://example.com/in/jo")).toBeNull();
  });
});

describe("matchMember", () => {
  const members = [
    { id: "a", name: "Jo Example", linkedin_url: "https://linkedin.com/in/jo-example" },
    { id: "b", name: "Sam Sample", linkedin_url: null },
    { id: "c", name: "Sam Sample", linkedin_url: null },
  ];

  it("matches by LinkedIn URL, then by exact name ignoring case and spacing", () => {
    expect(matchMember("www.linkedin.com/in/JO-EXAMPLE/", members)).toBe("a");
    expect(matchMember("  jo   example ", members)).toBe("a");
  });

  it("leaves a name that two members share unresolved", () => {
    expect(matchMember("Sam Sample", members)).toBeNull();
    expect(matchMember("Jo Exampl", members)).toBeNull();
  });
});
