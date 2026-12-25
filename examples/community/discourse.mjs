// Synthetic, reduced GET /t/42.json?include_raw=true and the capturing site's origin.
export const sample = {
  origin: 'https://forum.example',
  topic: {
    id: 42,
    archetype: 'regular',
    title: 'Why did the offline map lose the ferry stop?',
    posts_count: 2,
    post_stream: {
      stream: [610, 625],
      posts: [
        {
          id: 610,
          topic_id: 42,
          post_number: 1,
          post_type: 1,
          user_id: 17,
          username: 'pine',
          hidden: false,
          deleted_at: null,
          raw: 'The **ferry stop** disappeared after I refreshed the map offline.',
          cooked:
            '<p>The <strong>ferry stop</strong> disappeared after I refreshed the map offline.</p>',
        },
        {
          id: 625,
          topic_id: 42,
          post_number: 2,
          post_type: 1,
          user_id: 23,
          username: 'reed',
          hidden: false,
          deleted_at: null,
          raw: 'I reproduced this with the winter timetable.',
          cooked: '<p>I reproduced this with the winter timetable.</p>',
        },
      ],
    },
  },
}

function check(ok) {
  if (!ok) throw new TypeError('Invalid or incomplete Discourse topic')
}

function positive(id) {
  check(Number.isSafeInteger(id) && id > 0)
  return id
}

export function convert({ origin, topic }) {
  check(
    typeof origin === 'string' &&
      origin.startsWith('https://') &&
      new URL(origin).origin === origin,
  )
  check(topic.archetype === 'regular' && topic.deleted_at == null)
  const sourceId = `${origin}/t/${positive(topic.id)}`
  const { stream, posts } = topic.post_stream
  check(
    Array.isArray(stream) &&
      Array.isArray(posts) &&
      stream.length > 0 &&
      stream.length <= 256,
  )
  check(stream.length === topic.posts_count && posts.length === stream.length)
  const byId = new Map(posts.map((post) => [positive(post.id), post]))

  // Count every string selected by the lens, including the topic actor.
  let remaining = 64 * 1024
  function take(value, max = remaining) {
    check(typeof value === 'string' && value.isWellFormed() && value.trim())
    const bytes = Buffer.byteLength(value)
    remaining -= bytes
    check(bytes <= max && remaining >= 0)
    return value
  }

  let previous = 0
  const ordered = stream.map((id, index) => {
    const post = byId.get(id)
    check(post && post.topic_id === topic.id)
    byId.delete(id)
    check(
      post.post_type === 1 &&
        post.hidden === false &&
        post.deleted_at == null &&
        !post.user_deleted,
    )
    check(positive(post.post_number) > previous)
    if (index === 0) check(post.post_number === 1)
    previous = post.post_number
    return {
      anchor: take(`${sourceId}/post/${id}`, 512),
      authorId: take(`${origin}/user/${positive(post.user_id)}`, 512),
      raw: take(post.raw),
    }
  })
  return {
    $type: 'example.discourse.topic',
    format: 'discourse-topic/1',
    sourceId,
    title: take(topic.title, 1024),
    authorId: take(ordered[0].authorId, 512),
    posts: ordered,
  }
}
