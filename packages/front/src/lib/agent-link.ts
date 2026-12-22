/** Name of the address's parameter that says which agent a new conversation is for. */
const AGENT_PARAMETER = "agent";

/** The part of an address that is read here: SvelteKit's own address cannot be modified. */
type AddressWithQuery = { searchParams: Pick<URLSearchParams, "get"> };

/** The query to add to the new conversation's address so that it opens with this agent chosen. */
export function newConversationSearch(name: string): string {
  const parameters = new URLSearchParams({ [AGENT_PARAMETER]: name });
  return `?${parameters.toString()}`;
}

/** The agent this address asks a new conversation for; undefined when it names none. */
export function requestedAgent(url: AddressWithQuery): string | undefined {
  let name: string | undefined;
  const value = url.searchParams.get(AGENT_PARAMETER);
  if (value !== null && value !== "") {
    name = value;
  }
  return name;
}
