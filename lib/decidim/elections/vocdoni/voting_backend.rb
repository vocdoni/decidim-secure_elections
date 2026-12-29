# frozen_string_literal: true

require "digest"

module Decidim
  module Elections
    module Vocdoni
      # Registers the `vocdoni` voting backend with the client-side booth of
      # `decidim-elections`. The booth renders Decidim's own question, confirm
      # and receipt screens; `public/vocdoni/booth-adapter.js` authenticates
      # against the Vocdoni CSP and casts from the browser.
      module VotingBackend
        ADAPTER_PATH = "/vocdoni/booth-adapter.js"

        # Adapter URL with a content digest, so browsers and CDNs that cache the
        # fixed path (Cloudflare applies a 4 h browser TTL) fetch the new bundle
        # as soon as a deploy changes it.
        def self.adapter_script
          @adapter_script ||= begin
            file = Engine.root.join("public", ADAPTER_PATH.delete_prefix("/"))
            file.file? ? "#{ADAPTER_PATH}?v=#{Digest::SHA256.file(file).hexdigest[0, 12]}" : ADAPTER_PATH
          end
        end

        def self.available?
          Decidim::Elections.respond_to?(:voting_backends)
        end

        def self.register!
          unless available?
            raise ConfigurationError, "this Decidim has no voting backend registry (Decidim::Elections.voting_backends), " \
                                      "so a Vocdoni election would be voted, and stored, in Decidim itself"
          end
          return if Decidim::Elections.voting_backends.find(:vocdoni)

          Decidim::Elections.voting_backends.register(:vocdoni) do |manifest|
            manifest.transport = :client
            manifest.client_adapter = "vocdoni"
            manifest.client_script = adapter_script
            manifest.pre_ballot_partial = "decidim/elections/vocdoni/booth/otp_panel"
            manifest.receipt_partial = "decidim/elections/vocdoni/booth/receipt_note"
            manifest.vote_overwrite = false
            # Results stay hidden until the admin publishes them.
            manifest.live_tally = false

            manifest.applies_to { |election| election.vocdoni_process.present? }
            manifest.booth_config { |election, voter_uid:, **| booth_config(election, voter_uid:) }
            manifest.csp_directives { |_election| { "connect-src" => [Vocdoni.api_url.to_s.sub(%r{/+\z}, "")] } }
          end
        end

        # `voter_uid` is what the election's census minted for this session:
        # a signed-in participant for `internal_users`, a CSV row for
        # `token_csv` (whose voters need not have a Decidim account).
        def self.booth_config(election, voter_uid:)
          process = election.vocdoni_process
          subject = VoterCredential.subject_for(election, voter_uid)
          meta = process.questions_metadata.index_by { |row| row["decidim_question_id"].to_i }
          ready = process.published? && process.vocdoni_process_id.present?

          config = {
            apiUrl: Vocdoni.api_url,
            processId: ready ? process.vocdoni_process_id : nil,
            chainId: process.chain_id,
            explorerUrl: Vocdoni.explorer_url,
            castNotificationUrl: Decidim::EngineRouter.main_proxy(election.component).election_vocdoni_cast_notification_path(election),
            credentials: { memberNumber: VoterCredential.for(election, subject) },
            contact: booth_contact(process, subject),
            questions: booth_questions(election).map do |question|
              row = meta[question.id] || {}
              {
                questionId: question.id.to_s,
                title: question.body.to_h[I18n.locale.to_s].presence || question.body.to_h.values.grep(String).first.to_s,
                vocdoniQuestionId: row["vocdoni_question_id"],
                upstreamId: row["vocdoni_upstream_id"],
                choices: question.response_options.order(:id).each_with_index.to_h { |option, idx| [option.id.to_s, idx] }
              }
            end,
            i18n: I18n.t("decidim.elections.vocdoni.votes.page").slice(:status, :errors, :otp, :wait, :blocked, :receipt).merge(
              not_ready: I18n.t("decidim.elections.vocdoni.booth.launcher.not_ready",
                                default: "This election is not yet ready to accept votes on the blockchain. Please try again in a few moments.")
            )
          }
          config.merge!(per_question_config(election)) if election.per_question?
          config
        end

        # Where the one-time code goes. `channel` is the one the adapter uses: email
        # first, for elections saved with both.
        def self.booth_contact(process, subject)
          fields = process.metadata.to_h.dig("settings", "twofa_fields").to_a
          email = CensusMember.email(subject)
          phone = CensusMember.phone(subject) if fields.include?("phone")
          channel = %w(email phone).find { |field| fields.include?(field) }

          { email:, phone:, channel:, masked: channel == "phone" ? mask_phone(phone) : mask(email) }.compact
        end

        # A per-question booth only offers the questions the admin has opened
        # and not yet closed; the others are still paused (or ended) on chain.
        def self.booth_questions(election)
          election.per_question? ? election.questions.enabled.unpublished_results : election.questions
        end

        # The adapter polls `waitingUrl` after the voter is done with the open
        # questions and adds the next one to the booth when the admin opens it.
        def self.per_question_config(election)
          router = Decidim::EngineRouter.main_proxy(election.component)
          {
            perQuestion: true,
            waitingUrl: router.waiting_election_per_question_votes_path(election_id: election.id, format: :json),
            perQuestionI18n: I18n.t("decidim.elections.vocdoni.booth.per_question")
          }
        end

        def self.mask(email)
          return nil if email.blank?

          local, domain = email.split("@", 2)
          "#{local[0]}•••@#{domain}"
        end

        def self.mask_phone(phone)
          "•••#{phone[-2..]}" if phone.present?
        end
      end
    end
  end
end
